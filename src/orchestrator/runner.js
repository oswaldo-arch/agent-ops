/**
 * Run loop.
 *
 * Ties the registry, the policy engine and the model together. Every action
 * an agent returns passes through policy before anything happens, and the
 * whole run is appended to a trace so a human can see why the system did
 * what it did. The trace is not optional: an agency cannot defend an agent's
 * behaviour to a client without one.
 */

const { DECISIONS } = require('../guardrails/policy');

class Runner {
  /**
   * @param {object} deps
   * @param {AgentRegistry} deps.registry
   * @param {PolicyEngine} deps.policy
   * @param {function} deps.callModel      async ({agent, state}) => {output, actions}
   * @param {function} deps.executeAction  async (action) => result
   * @param {function} [deps.onApprovalNeeded] async (action, context) => void
   */
  constructor({ registry, policy, callModel, executeAction, onApprovalNeeded = async () => {} }) {
    Object.assign(this, { registry, policy, callModel, executeAction, onApprovalNeeded });
  }

  /**
   * @param {string} startAgentId
   * @param {object} initialState
   * @returns {Promise<{state:object, trace:Array, pendingApprovals:Array}>}
   */
  async run(startAgentId, initialState = {}) {
    const state = { ...initialState };
    const trace = [];
    const pendingApprovals = [];
    const runId = initialState.runId ?? `run_${Date.now()}`;

    for (const agentId of this.registry.chainFrom(startAgentId)) {
      const agent = this.registry.get(agentId);
      this.registry.checkInputs(agentId, state);

      const { output = {}, actions = [] } = await this.callModel({ agent, state });
      this.registry.checkOutputs(agentId, output);
      Object.assign(state, output);

      for (const action of actions) {
        const context = { agent: agentId, runId };
        const verdict = this.policy.evaluate({ ...action, tenantId: state.tenantId }, context);

        if (verdict.decision === DECISIONS.DENY) {
          trace.push({ agentId, action, verdict, executed: false });
          continue;
        }

        if (verdict.decision === DECISIONS.REQUIRE_APPROVAL) {
          pendingApprovals.push({ action, verdict, context });
          await this.onApprovalNeeded(action, context);
          trace.push({ agentId, action, verdict, executed: false });
          continue;
        }

        const result = await this.executeAction(action);
        trace.push({ agentId, action, verdict, executed: true, result });
      }

      trace.push({ agentId, output: Object.keys(output) });
    }

    return { state, trace, pendingApprovals };
  }
}

module.exports = { Runner };
