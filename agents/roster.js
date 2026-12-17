/**
 * The roster.
 *
 * Each entry is a narrow role. The split follows how the work actually
 * breaks down on a client build: someone has to understand the business
 * before anyone designs anything, someone has to design before anyone
 * builds, and critically, the agent that verifies the work is never the
 * agent that produced it. Self-grading agents pass their own work.
 */

const { AgentRegistry } = require('../src/orchestrator/registry');

const AGENTS = [
  {
    id: 'discovery',
    role: 'Turn a client conversation into a written picture of how the business actually runs today',
    requires: ['tenantId', 'transcript'],
    produces: ['currentState', 'statedPainPoints'],
    handoff: 'process-mapper',
    tier: 'read',
  },
  {
    id: 'process-mapper',
    role: 'Map every system, handoff and manual step, and mark which steps are repetitive',
    requires: ['currentState'],
    produces: ['processMap', 'manualSteps'],
    handoff: 'opportunity-scorer',
    tier: 'read',
  },
  {
    id: 'opportunity-scorer',
    role: 'Rank the manual steps by hours returned against build cost, so the first build is the one that pays',
    requires: ['manualSteps'],
    produces: ['rankedOpportunities'],
    handoff: 'planner',
    tier: 'read',
  },
  {
    id: 'planner',
    role: 'Turn the top opportunity into a build plan with phases, dependencies and a definition of done',
    requires: ['rankedOpportunities', 'processMap'],
    produces: ['buildPlan'],
    handoff: 'plan-reviewer',
    tier: 'read',
  },
  {
    id: 'plan-reviewer',
    role: 'Attack the plan before it is built: missing dependencies, unstated assumptions, steps with no rollback',
    requires: ['buildPlan'],
    produces: ['planReview', 'planApproved'],
    handoff: 'integration-designer',
    tier: 'read',
  },
  {
    id: 'integration-designer',
    role: 'Specify the integration: triggers, payload shapes, field mapping, idempotency and match keys',
    requires: ['buildPlan'],
    produces: ['integrationSpec'],
    handoff: 'builder',
    tier: 'read',
  },
  {
    id: 'builder',
    role: 'Build the workflow against the spec and nothing beyond it',
    requires: ['integrationSpec'],
    produces: ['artifacts'],
    handoff: 'qa-tester',
    tier: 'write',
  },
  {
    id: 'qa-tester',
    role: 'Test end to end against the definition of done, including the failure paths, using test records only',
    requires: ['artifacts', 'buildPlan'],
    produces: ['testResults'],
    handoff: 'release-gate',
    tier: 'write',
  },
  {
    id: 'release-gate',
    role: 'Refuse release until every test passes and every customer-facing message has been seen by a human',
    requires: ['testResults'],
    produces: ['releaseDecision'],
    handoff: 'run-auditor',
    tier: 'read',
  },
  {
    id: 'run-auditor',
    role: 'After go-live, confirm each run actually fired, reprocess retryable failures, escalate the rest',
    requires: ['artifacts'],
    produces: ['auditSummary'],
    handoff: 'documenter',
    tier: 'write',
  },
  {
    id: 'documenter',
    role: 'Write the SOP in the client vocabulary, not the platform vocabulary, so a non-technical owner can use it',
    requires: ['artifacts', 'testResults'],
    produces: ['sop'],
    handoff: 'progress-reporter',
    tier: 'read',
  },
  {
    id: 'progress-reporter',
    role: 'Report what shipped, what is in review, what is blocked and who owns the next move',
    requires: ['auditSummary', 'sop'],
    produces: ['statusReport'],
    handoff: null,
    tier: 'read',
  },
];

function buildRegistry(agents = AGENTS) {
  const registry = new AgentRegistry();
  for (const agent of agents) registry.register(agent);
  return registry;
}

module.exports = { AGENTS, buildRegistry };
