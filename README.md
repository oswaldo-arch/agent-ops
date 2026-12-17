# agent-ops

[![tests](https://github.com/oswaldo-arch/agent-ops/actions/workflows/ci.yml/badge.svg)](https://github.com/oswaldo-arch/agent-ops/actions/workflows/ci.yml)

A guardrailed multi-agent framework for building and running client automation,
extracted from how I actually do this work for small and mid-sized businesses.

The short version: agents propose, policy decides, a separate auditor verifies
after the fact, and nothing customer-facing goes out without a human seeing it.

```bash
npm test     # 24 tests, no dependencies, no config
```

```js
const { PolicyEngine, DECISIONS, RunAuditor, buildRegistry, Runner } = require('agent-ops');

// Pre-approve one signed-off template; everything else on that channel still
// queues for a human.
const policy = new PolicyEngine({
  rules: [{
    id: 'approved-welcome',
    type: 'email.send',
    decision: DECISIONS.ALLOW,
    when: (action) => action.payload.templateId === 'welcome-v3',
  }],
});

const runner = new Runner({
  registry: buildRegistry(),
  policy,
  callModel,        // async ({ agent, state }) => ({ output, actions })
  executeAction,    // async (action) => result
  onApprovalNeeded, // async (action, context) => void
});

const { state, trace, pendingApprovals } = await runner.run('discovery', {
  tenantId: 'acme',
  transcript,
});
```

## Why it exists

I build automation for clients across home services, lending, retail, travel
and events. The failures repeat regardless of industry:

- A workflow errors overnight, nothing is watching the log, and the business
  keeps assuming it ran.
- An integration matches contacts on email alone and quietly fills the CRM
  with duplicates until reporting stops being trusted.
- A capable system with inbox and CRM access sends something confidently wrong
  to a real customer.
- The whole thing only works while the person who built it is still around.

Each one of those shaped a piece of this repo.

## What is in here

| Path | What it does |
|---|---|
| `src/guardrails/policy.js` | Risk-tiered policy engine. Returns allow, require_approval or deny for every proposed action, before it runs. |
| `src/verification/run-audit.js` | Post-run auditor. Checks whether a run actually fired, reprocesses retryable failures with backoff, escalates terminal ones. |
| `src/orchestrator/registry.js` | Agent registry. Validates each agent's declared inputs and outputs, and catches handoff cycles at load time. |
| `src/orchestrator/runner.js` | Run loop. Routes every proposed action through policy and appends a full trace. |
| `src/patterns/match-contact.js` | Contact matching with ordered fallback identifiers. The fix for duplicate records, applied before creation rather than cleaned up after. |
| `agents/roster.js` | The twelve roles and their handoffs. |
| `docs/architecture.md` | Why it is shaped this way, decision by decision. |

## The approval gate

Every action carries a risk tier, and the tier sets the default:

| Tier | Covers | Default |
|---|---|---|
| `read` | Reads data, changes nothing | allow |
| `write` | Internal records: fields, tasks, notes | allow |
| `external` | Anything a customer sees: email, SMS, voice, outbound webhook | require approval |
| `financial` | Moves money or creates an obligation | deny |
| `destructive` | Deletes or overwrites unrecoverable data | deny |

Rules open narrow, specific gaps. A client who has signed off on a welcome
email gets a rule allowing `email.send` only when the payload carries that
exact template id; every other message on that channel still queues. That is
how the approval load falls over time without giving up the gate.

An unknown tier throws rather than being guessed. An action with no matching
rule falls back to its tier default rather than being let through.

## The verification layer

Platform dashboards will tell you a run failed. They will not tell anyone who
is not looking. The auditor runs on a delay after a trigger should have fired,
asks the platform what actually happened, and then:

- succeeded, record it
- failed and retryable (rate limit, timeout, 5xx), reprocess with exponential
  backoff and jitter, up to a limit
- failed and terminal (validation, bad payload), stop and escalate to a human
- still in flight, poll with backoff, but only up to a cap; a run that never
  reaches a terminal state is escalated as stalled rather than polled forever

The delay is deliberate. Checking immediately flags runs that are simply still
in flight. Treating a validation error as retryable just writes the same
failure to the log three more times. And the poll cap matters for the same
reason the auditor exists at all: a worker that dies mid-run leaves the run
non-terminal, and an auditor that waits on it indefinitely reproduces the exact
silent failure it was built to catch.

## The roles

Twelve narrow roles rather than one capable agent, because a narrow role can be
tested and a broad one drifts:

`discovery` → `process-mapper` → `opportunity-scorer` → `planner` →
`plan-reviewer` → `integration-designer` → `builder` → `qa-tester` →
`release-gate` → `run-auditor` → `documenter` → `progress-reporter`

The split that matters most: the agent that verifies work is never the agent
that produced it. `plan-reviewer` attacks the planner's output, `qa-tester`
tests the builder's. An agent grading its own work passes itself every time.

Each role declares what it requires from run state and what it must produce.
If `planner` returns without a `buildPlan`, the run stops there with a clear
error instead of handing an empty object downstream and getting a confused
answer three steps later.

## Status and scope

This is the framework layer, published as a reference implementation. The
orchestrator is model-agnostic by design: `callModel` and `executeAction` are
injected, which is what makes every agent testable against a stub and what
keeps platform adapters out of the core.

Not included: client credentials, client data, or any workflow belonging to a
client engagement. The patterns here are generic by intent.

## License

MIT
