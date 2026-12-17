/**
 * Plain node:test suite. No framework, no config.
 * Run with: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { PolicyEngine, DECISIONS } = require('../src/guardrails/policy');
const { RunAuditor, isRetryable, backoffMs } = require('../src/verification/run-audit');
const { buildRegistry, AGENTS } = require('../agents/roster');
const { Runner } = require('../src/orchestrator/runner');

test('policy denies financial actions by default', () => {
  const engine = new PolicyEngine();
  const { decision } = engine.evaluate({
    type: 'invoice.charge', tier: 'financial', tenantId: 't1', payload: {},
  });
  assert.equal(decision, DECISIONS.DENY);
});

test('policy sends customer-facing actions to approval by default', () => {
  const engine = new PolicyEngine();
  const { decision } = engine.evaluate({
    type: 'sms.send', tier: 'external', tenantId: 't1', payload: {},
  });
  assert.equal(decision, DECISIONS.REQUIRE_APPROVAL);
});

test('a rule can pre-approve a known template, and only that template', () => {
  const engine = new PolicyEngine({
    rules: [{
      id: 'approved-template',
      type: 'email.send',
      decision: DECISIONS.ALLOW,
      when: (a) => a.payload.templateId === 'welcome-v3',
    }],
  });
  const approved = engine.evaluate({
    type: 'email.send', tier: 'external', tenantId: 't1', payload: { templateId: 'welcome-v3' },
  });
  const adhoc = engine.evaluate({
    type: 'email.send', tier: 'external', tenantId: 't1', payload: { templateId: 'freestyle' },
  });
  assert.equal(approved.decision, DECISIONS.ALLOW);
  assert.equal(adhoc.decision, DECISIONS.REQUIRE_APPROVAL);
});

test('rules are scoped per tenant', () => {
  const engine = new PolicyEngine({
    rules: [{ id: 'tenant-a-only', tenantId: 'a', tier: 'external', decision: DECISIONS.ALLOW }],
  });
  assert.equal(engine.evaluate({ type: 'email.send', tier: 'external', tenantId: 'a' }).decision, DECISIONS.ALLOW);
  assert.equal(engine.evaluate({ type: 'email.send', tier: 'external', tenantId: 'b' }).decision, DECISIONS.REQUIRE_APPROVAL);
});

test('unknown risk tier is rejected rather than guessed', () => {
  const engine = new PolicyEngine();
  assert.throws(() => engine.evaluate({ type: 'x', tier: 'made-up', tenantId: 't1' }), TypeError);
});

test('retryable classifier separates transport faults from validation faults', () => {
  assert.equal(isRetryable('429 rate limit exceeded'), true);
  assert.equal(isRetryable('ECONNRESET'), true);
  assert.equal(isRetryable('Invalid email address'), false);
});

test('backoff grows and stays under the cap', () => {
  const first = backoffMs(1, 1000, 10_000);
  const later = backoffMs(8, 1000, 10_000);
  assert.ok(first < later);
  assert.ok(later <= 12_000); // cap plus max jitter
});

test('auditor reprocesses a retryable failure and reports success', async () => {
  const statuses = ['failed', 'succeeded'];
  let i = 0;
  const platform = {
    getRun: async () => ({ status: statuses[i], error: statuses[i] === 'failed' ? '503' : null }),
    reprocess: async () => { i += 1; },
  };
  const escalated = [];
  const store = { record: async () => {}, escalate: async (e) => escalated.push(e) };
  const auditor = new RunAuditor({ platform, store, sleep: async () => {} });
  const result = await auditor.audit('run_1');
  assert.equal(result.outcome, 'succeeded');
  assert.equal(escalated.length, 0);
});

test('auditor does not retry a terminal failure, it escalates', async () => {
  const platform = {
    getRun: async () => ({ status: 'failed', error: 'missing required field: email' }),
    reprocess: async () => { throw new Error('should not reprocess a terminal failure'); },
  };
  const escalated = [];
  const store = { record: async () => {}, escalate: async (e) => escalated.push(e) };
  const auditor = new RunAuditor({ platform, store, sleep: async () => {} });
  const result = await auditor.audit('run_2');
  assert.equal(result.outcome, 'terminal');
  assert.equal(escalated.length, 1);
});

test('registry rejects an agent run without its required inputs', () => {
  const registry = buildRegistry();
  assert.throws(() => registry.checkInputs('process-mapper', {}), /missing required state/);
});

test('registry rejects an agent that did not produce what it promised', () => {
  const registry = buildRegistry();
  assert.throws(() => registry.checkOutputs('planner', {}), /did not produce/);
});

test('the roster forms an acyclic chain', () => {
  const registry = buildRegistry();
  const chain = registry.chainFrom('discovery');
  assert.equal(chain.length, AGENTS.length);
  assert.equal(chain.at(-1), 'progress-reporter');
});

test('a handoff cycle is caught rather than looping forever', () => {
  const registry = buildRegistry([
    { id: 'a', role: 'r', tier: 'read', handoff: 'b' },
    { id: 'b', role: 'r', tier: 'read', handoff: 'a' },
  ]);
  assert.throws(() => registry.chainFrom('a'), /cycle detected/);
});

test('runner parks a customer-facing action instead of sending it', async () => {
  const registry = buildRegistry([
    { id: 'solo', role: 'sends things', tier: 'external', requires: [], produces: ['done'] },
  ]);
  const executed = [];
  const runner = new Runner({
    registry,
    policy: new PolicyEngine(),
    callModel: async () => ({
      output: { done: true },
      actions: [{ type: 'email.send', tier: 'external', payload: { to: 'client@example.com' } }],
    }),
    executeAction: async (a) => { executed.push(a); return 'sent'; },
  });
  const { pendingApprovals, trace } = await runner.run('solo', { tenantId: 't1' });
  assert.equal(executed.length, 0, 'nothing should have been sent');
  assert.equal(pendingApprovals.length, 1);
  assert.equal(trace.find((t) => t.action)?.executed, false);
});

test('runner executes a low-risk action without asking', async () => {
  const registry = buildRegistry([
    { id: 'solo', role: 'updates a record', tier: 'write', requires: [], produces: ['done'] },
  ]);
  const executed = [];
  const runner = new Runner({
    registry,
    policy: new PolicyEngine(),
    callModel: async () => ({
      output: { done: true },
      actions: [{ type: 'crm.contact.update', tier: 'write', payload: { id: 'c1' } }],
    }),
    executeAction: async (a) => { executed.push(a); return 'ok'; },
  });
  const { pendingApprovals } = await runner.run('solo', { tenantId: 't1' });
  assert.equal(executed.length, 1);
  assert.equal(pendingApprovals.length, 0);
});

test('auditor escalates a run stuck in flight instead of polling forever', async () => {
  let polls = 0;
  const platform = {
    getRun: async () => { polls += 1; return { status: 'running' }; },
    reprocess: async () => { throw new Error('a stalled run must not be reprocessed'); },
  };
  const escalated = [];
  const store = { record: async () => {}, escalate: async (e) => escalated.push(e) };
  const auditor = new RunAuditor({ platform, store, sleep: async () => {} });

  const result = await auditor.audit('stalled_run', { maxPolls: 4 });

  assert.equal(result.outcome, 'stalled');
  assert.equal(result.polls, 4);
  assert.equal(polls, 4, 'polling must stop at the cap');
  assert.equal(escalated.length, 1, 'a stalled run has to reach a human');
});

test('a slow run that finishes is still reported as a success', async () => {
  const statuses = ['running', 'running', 'succeeded'];
  let i = 0;
  const platform = {
    getRun: async () => ({ status: statuses[i++] }),
    reprocess: async () => {},
  };
  const store = { record: async () => {}, escalate: async () => {} };
  const auditor = new RunAuditor({ platform, store, sleep: async () => {} });
  const result = await auditor.audit('slow_run', { maxPolls: 5 });
  assert.equal(result.outcome, 'succeeded');
});

test('the package root exports the full public surface', () => {
  const api = require('../index.js');
  for (const name of [
    'PolicyEngine', 'DECISIONS', 'TIER_DEFAULTS',
    'RunAuditor', 'isRetryable', 'backoffMs',
    'AgentRegistry', 'Runner', 'AGENTS', 'buildRegistry', 'matchContact',
  ]) {
    assert.ok(api[name], `missing export: ${name}`);
  }
});
