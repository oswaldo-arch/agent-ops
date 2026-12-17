/**
 * Contact matching with fallback identifiers.
 *
 * The most common integration bug I have had to fix is duplicate contacts,
 * and the cause is almost always the same: the integration matches on email
 * only. One customer orders under work@example.com and later under a personal
 * address, and the CRM now holds two people. Revenue reporting splits, the
 * follow-up sequence fires twice, and the owner stops trusting the dashboard.
 *
 * The fix is not a nightly dedupe job, which cleans up after the damage.
 * It is a match check with ordered fallback identifiers that runs BEFORE
 * anything is created.
 *
 * Order matters. Email is checked first because it is the strongest single
 * identifier. Phone plus name is next, because a phone number alone is shared
 * (a household, an office line) and a name alone collides constantly.
 */

/** Normalizes so trivial formatting differences do not create a new record. */
function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase() || null;
}

/** Keeps the last 10 digits, so +1 (555) 010-7788 and 5550107788 match. */
function normalizePhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

function normalizeName(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .replace(/\s+/g, ' ') || null;
}

/**
 * Ordered strategies. Each returns a query the caller runs against the CRM,
 * or null when the incoming record lacks the fields that strategy needs.
 */
const STRATEGIES = [
  {
    id: 'email',
    confidence: 'high',
    build: (c) => {
      const email = normalizeEmail(c.email);
      return email ? { email } : null;
    },
  },
  {
    id: 'phone+name',
    confidence: 'medium',
    build: (c) => {
      const phone = normalizePhone(c.phone);
      const name = normalizeName(`${c.firstName ?? ''} ${c.lastName ?? ''}`);
      return phone && name ? { phone, name } : null;
    },
  },
];

/**
 * @param {object} incoming             the record from the source system
 * @param {function} search             async (query) => array of candidates
 * @param {object} [opts]
 * @param {boolean} [opts.requireUnique=true]  treat multiple hits as ambiguous
 *                                             rather than picking one
 * @returns {Promise<{decision:string, match?:object, strategy?:string,
 *                    confidence?:string, candidates?:number}>}
 *
 * decision is one of:
 *   'matched'   - update this record
 *   'create'    - no existing record found, safe to create
 *   'ambiguous' - more than one candidate; do not guess, send to review
 */
async function matchContact(incoming, search, { requireUnique = true } = {}) {
  for (const strategy of STRATEGIES) {
    const query = strategy.build(incoming);
    if (!query) continue;

    const candidates = await search(query);
    if (!candidates?.length) continue;

    if (candidates.length > 1 && requireUnique) {
      // Two records already match. Merging automatically risks joining two
      // real people; creating a third makes it worse. A human decides.
      return {
        decision: 'ambiguous',
        strategy: strategy.id,
        confidence: strategy.confidence,
        candidates: candidates.length,
      };
    }

    return {
      decision: 'matched',
      match: candidates[0],
      strategy: strategy.id,
      confidence: strategy.confidence,
    };
  }

  return { decision: 'create' };
}

module.exports = { matchContact, normalizeEmail, normalizePhone, normalizeName, STRATEGIES };
