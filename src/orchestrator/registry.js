/**
 * Agent registry and handoff.
 *
 * An "agent" here is a narrow role with a defined contract: what it needs,
 * what it produces, and which agent it hands to next. Keeping each role
 * narrow is the point. A single agent told to "handle the client" drifts
 * and cannot be tested; a planner that only produces a plan can be graded
 * against a schema.
 *
 * The registry does not call any model. It validates the contract and
 * routes. The model call lives in the runner, which makes every agent
 * testable with a stub.
 */

class AgentRegistry {
  constructor() {
    this.agents = new Map();
  }

  /**
   * @param {object} agent
   * @param {string} agent.id
   * @param {string} agent.role         one line, what it is responsible for
   * @param {string[]} agent.requires   keys expected on the run state
   * @param {string[]} agent.produces   keys it writes to the run state
   * @param {string} [agent.handoff]    id of the next agent, if fixed
   * @param {string} agent.tier         highest risk tier it may request
   */
  register(agent) {
    for (const field of ['id', 'role', 'tier']) {
      if (!agent?.[field]) throw new TypeError(`agent.${field} is required`);
    }
    if (this.agents.has(agent.id)) {
      throw new Error(`agent already registered: ${agent.id}`);
    }
    this.agents.set(agent.id, {
      requires: [],
      produces: [],
      handoff: null,
      ...agent,
    });
    return this;
  }

  get(id) {
    const agent = this.agents.get(id);
    if (!agent) throw new Error(`unknown agent: ${id}`);
    return agent;
  }

  list() {
    return [...this.agents.values()];
  }

  /**
   * Checks that the run state satisfies an agent's inputs before it runs.
   * Catching a missing input here is far cheaper than discovering it from
   * a confused model response three steps later.
   */
  checkInputs(id, state) {
    const missing = this.get(id).requires.filter((k) => !(k in state));
    if (missing.length) {
      throw new Error(`agent "${id}" missing required state: ${missing.join(', ')}`);
    }
    return true;
  }

  /**
   * Checks that an agent produced what it promised. An agent that returns
   * partial output is a bug, not a result to pass downstream.
   */
  checkOutputs(id, output) {
    const missing = this.get(id).produces.filter((k) => !(k in output));
    if (missing.length) {
      throw new Error(`agent "${id}" did not produce: ${missing.join(', ')}`);
    }
    return true;
  }

  /**
   * Walks fixed handoffs from a starting agent and fails loudly on a cycle,
   * so a misconfigured chain is caught at load time, not at 2am in a run.
   */
  chainFrom(id) {
    const chain = [];
    const seen = new Set();
    let current = id;
    while (current) {
      if (seen.has(current)) {
        throw new Error(`handoff cycle detected at "${current}"`);
      }
      seen.add(current);
      chain.push(current);
      current = this.get(current).handoff;
    }
    return chain;
  }
}

module.exports = { AgentRegistry };
