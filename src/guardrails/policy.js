/**
 * Policy engine.
 *
 * Every action an agent wants to take is evaluated here before it runs.
 * The engine returns one of three decisions:
 *
 *   allow            - run it, log it
 *   require_approval - park it in the approval queue, notify a human
 *   deny             - refuse it, log the reason
 *
 * Design note: the engine is deliberately "deny by default" for any action
 * whose risk tier is not explicitly covered by a rule. In an agency setting
 * the cost of an agent doing something unexpected to a client's CRM is much
 * higher than the cost of a human clearing a queue item.
 */

const DECISIONS = Object.freeze({
  ALLOW: 'allow',
  REQUIRE_APPROVAL: 'require_approval',
  DENY: 'deny',
});

/**
 * Risk tiers. The tier drives the default decision when no rule matches
 * more specifically.
 *
 *   read      - reads data, changes nothing
 *   write     - changes internal records (CRM fields, tasks, notes)
 *   external  - anything the end customer sees (email, SMS, voice, webhook out)
 *   financial - moves money or creates a financial obligation
 *   destructive - deletes or overwrites data that cannot be recovered
 */
const TIER_DEFAULTS = Object.freeze({
  read: DECISIONS.ALLOW,
  write: DECISIONS.ALLOW,
  external: DECISIONS.REQUIRE_APPROVAL,
  financial: DECISIONS.DENY,
  destructive: DECISIONS.DENY,
});

class PolicyEngine {
  /**
   * @param {object} opts
   * @param {Array<Rule>} opts.rules      ordered; first match wins
   * @param {object} [opts.tierDefaults]  override TIER_DEFAULTS per tenant
   * @param {function} [opts.logger]
   */
  constructor({ rules = [], tierDefaults = {}, logger = () => {} } = {}) {
    this.rules = rules;
    this.tierDefaults = { ...TIER_DEFAULTS, ...tierDefaults };
    this.logger = logger;
  }

  /**
   * @param {object} action
   * @param {string} action.type      e.g. 'crm.contact.update', 'email.send'
   * @param {string} action.tier      one of the risk tiers above
   * @param {string} action.tenantId
   * @param {object} action.payload
   * @param {object} [context]        run metadata: agent, runId, dryRun
   * @returns {{decision: string, reason: string, ruleId: string|null}}
   */
  evaluate(action, context = {}) {
    this.#assertValid(action);

    for (const rule of this.rules) {
      if (!this.#matches(rule, action, context)) continue;

      const result = {
        decision: rule.decision,
        reason: rule.reason || `matched rule ${rule.id}`,
        ruleId: rule.id,
      };
      this.logger({ event: 'policy.decision', action, context, ...result });
      return result;
    }

    const fallback = this.tierDefaults[action.tier] ?? DECISIONS.DENY;
    const result = {
      decision: fallback,
      reason: `no rule matched; tier "${action.tier}" default`,
      ruleId: null,
    };
    this.logger({ event: 'policy.decision', action, context, ...result });
    return result;
  }

  #matches(rule, action, context) {
    if (rule.tenantId && rule.tenantId !== action.tenantId) return false;
    if (rule.tier && rule.tier !== action.tier) return false;
    if (rule.type && !matchType(rule.type, action.type)) return false;
    if (typeof rule.when === 'function' && !rule.when(action, context)) return false;
    return true;
  }

  #assertValid(action) {
    if (!action || typeof action !== 'object') {
      throw new TypeError('action must be an object');
    }
    for (const field of ['type', 'tier', 'tenantId']) {
      if (!action[field]) throw new TypeError(`action.${field} is required`);
    }
    if (!(action.tier in this.tierDefaults)) {
      throw new TypeError(`unknown risk tier: ${action.tier}`);
    }
  }
}

/**
 * Supports exact match and a single trailing wildcard segment:
 *   'crm.contact.*' matches 'crm.contact.update'
 *   'crm.*'         matches 'crm.contact.update'
 */
function matchType(pattern, type) {
  if (pattern === type) return true;
  if (!pattern.endsWith('*')) return false;
  const prefix = pattern.slice(0, -1);
  return type.startsWith(prefix);
}

module.exports = { PolicyEngine, DECISIONS, TIER_DEFAULTS, matchType };
