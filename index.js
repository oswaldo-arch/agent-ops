/**
 * Public entry point.
 *
 * Importing from the package root keeps consumers off internal paths, so the
 * layout underneath can change without breaking anyone.
 */

const { PolicyEngine, DECISIONS, TIER_DEFAULTS } = require('./src/guardrails/policy');
const {
  RunAuditor,
  isRetryable,
  backoffMs,
  DEFAULT_DELAY_MS,
  DEFAULT_MAX_POLLS,
} = require('./src/verification/run-audit');
const { AgentRegistry } = require('./src/orchestrator/registry');
const { Runner } = require('./src/orchestrator/runner');
const { matchContact } = require('./src/patterns/match-contact');
const { AGENTS, buildRegistry } = require('./agents/roster');

module.exports = {
  // guardrails
  PolicyEngine,
  DECISIONS,
  TIER_DEFAULTS,
  // verification
  RunAuditor,
  isRetryable,
  backoffMs,
  DEFAULT_DELAY_MS,
  DEFAULT_MAX_POLLS,
  // orchestration
  AgentRegistry,
  Runner,
  AGENTS,
  buildRegistry,
  // patterns
  matchContact,
};
