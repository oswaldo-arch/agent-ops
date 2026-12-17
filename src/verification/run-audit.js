/**
 * Run auditor.
 *
 * Problem this solves: an automation that fails silently is worse than one
 * that never existed, because the business keeps assuming it ran. Platform
 * dashboards tell you a run errored, but nobody is watching the dashboard.
 *
 * This auditor runs on a delay after a trigger should have fired, asks the
 * platform what actually happened, and takes one of three paths:
 *
 *   succeeded        -> record and move on
 *   failed, retryable-> reprocess with backoff, up to maxAttempts
 *   failed, terminal -> stop retrying and escalate to a human
 *
 * The delay matters. Checking immediately gives false failures on runs that
 * are still in flight; the default below is five minutes, which in practice
 * clears async steps (email sends, webhook round trips) without letting a
 * real failure sit unnoticed for long.
 */

const DEFAULT_DELAY_MS = 5 * 60 * 1000;

// A run stuck in "running" must not poll forever. Platforms do leave runs in a
// non-terminal state (a worker dies mid-execution, a queue stalls), and an
// auditor that waits on one of those indefinitely is the same silent failure
// this module exists to prevent. After this many polls the run is escalated as
// stalled so a human sees it.
const DEFAULT_MAX_POLLS = 10;

// Errors worth retrying: transient transport and rate limits.
// Everything else is treated as terminal, because retrying a validation
// error just burns quota and fills the log with the same failure.
const RETRYABLE = [
  /rate.?limit/i,
  /timeout/i,
  /ETIMEDOUT/,
  /ECONNRESET/,
  /socket hang up/i,
  /\b(429|502|503|504)\b/,
];

function isRetryable(error) {
  const text = String(error?.message ?? error ?? '');
  return RETRYABLE.some((re) => re.test(text));
}

/** Exponential backoff with jitter, so retries do not stampede. */
function backoffMs(attempt, baseMs = 30_000, capMs = 15 * 60 * 1000) {
  const exponential = Math.min(capMs, baseMs * 2 ** (attempt - 1));
  const jitter = Math.random() * exponential * 0.2;
  return Math.round(exponential + jitter);
}

class RunAuditor {
  /**
   * @param {object} deps
   * @param {object} deps.platform  adapter: getRun(runId), reprocess(runId)
   * @param {object} deps.store     adapter: record(entry), escalate(entry)
   * @param {function} [deps.sleep]
   * @param {function} [deps.logger]
   */
  constructor({ platform, store, sleep = defaultSleep, logger = () => {} }) {
    if (!platform?.getRun || !platform?.reprocess) {
      throw new TypeError('platform adapter must implement getRun and reprocess');
    }
    if (!store?.record || !store?.escalate) {
      throw new TypeError('store adapter must implement record and escalate');
    }
    this.platform = platform;
    this.store = store;
    this.sleep = sleep;
    this.logger = logger;
  }

  /**
   * @param {string} runId
   * @param {object} [opts]
   * @param {number} [opts.maxAttempts=3]   reprocess attempts before giving up
   * @param {number} [opts.maxPolls=10]     polls of an in-flight run before
   *                                        treating it as stalled
   * @param {number} [opts.delayMs]
   * @returns {Promise<{runId:string, outcome:string, attempts:number,
   *                    polls?:number, error?:string}>}
   */
  async audit(runId, {
    maxAttempts = 3,
    maxPolls = DEFAULT_MAX_POLLS,
    delayMs = DEFAULT_DELAY_MS,
  } = {}) {
    await this.sleep(delayMs);

    let attempts = 0;
    let polls = 0;
    let lastError = null;

    while (attempts < maxAttempts) {
      const run = await this.platform.getRun(runId);

      if (run.status === 'succeeded') {
        const entry = { runId, outcome: 'succeeded', attempts };
        await this.store.record(entry);
        this.logger({ event: 'audit.succeeded', ...entry });
        return entry;
      }

      if (run.status === 'running') {
        // Still in flight. Waiting is not counted as an attempt, so a slow run
        // is not mistaken for a failure, but the wait is bounded: see
        // DEFAULT_MAX_POLLS above.
        polls += 1;
        if (polls >= maxPolls) {
          const entry = {
            runId,
            outcome: 'stalled',
            attempts,
            polls,
            error: `run still in flight after ${polls} polls`,
          };
          await this.store.escalate(entry);
          this.logger({ event: 'audit.stalled', ...entry });
          return entry;
        }
        await this.sleep(backoffMs(polls));
        continue;
      }

      lastError = run.error ?? 'unknown failure';

      if (!isRetryable(lastError)) {
        const entry = { runId, outcome: 'terminal', attempts, error: String(lastError) };
        await this.store.escalate(entry);
        this.logger({ event: 'audit.terminal', ...entry });
        return entry;
      }

      attempts += 1;
      if (attempts >= maxAttempts) break;

      this.logger({ event: 'audit.retry', runId, attempt: attempts, error: String(lastError) });
      await this.sleep(backoffMs(attempts));
      // reprocess starts the run again; the next getRun may legitimately come
      // back as "running" rather than a final status, which the poll branch
      // above handles.
      await this.platform.reprocess(runId);
    }

    const entry = {
      runId,
      outcome: 'exhausted',
      attempts,
      error: String(lastError),
    };
    await this.store.escalate(entry);
    this.logger({ event: 'audit.exhausted', ...entry });
    return entry;
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = { RunAuditor, isRetryable, backoffMs, DEFAULT_DELAY_MS, DEFAULT_MAX_POLLS };
