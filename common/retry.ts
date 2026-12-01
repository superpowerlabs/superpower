// The ONE home of retrying a call that was told to slow down. The service says how long to wait (a
// "retry-after" header, in seconds); we wait that long, at most `capSeconds`, and try again, up to `tries` times.
// Anywhere else that reads a retry-after header is a second home (proof/guards/one-home.mjs).
//
// Moved, not rewritten, from the earlier chat front src/fronts/slack.mjs SlackApi.call, the one copy that obeyed the service's wait.
// The other copies (the earlier chat front fronts/webhook.mjs, a fixed 1.5 s; plugin/bridge.mjs, a fixed 2 s) ignored it.
// Behaviour checks: proof/checks/common.ts.

/** The wait a "retry-after" value asks for, in seconds: the value, or `fallback` when missing or unreadable, at most `cap`. */
export function waitSeconds(retryAfter: string | null | undefined, fallback = 1, cap = 30): number {
  const n = Number(retryAfter ?? fallback);
  return Math.min(Number.isFinite(n) && n >= 0 ? n : fallback, cap);
}

/** For a web call: the "retry-after" value when the answer is 429 (too many requests, "" when it gives none), else null. */
export function httpSlowDown(res: { status: number; headers: { get(name: string): string | null } }): string | null {
  return res.status === 429 ? res.headers.get("retry-after") ?? "" : null;
}

export type RetryOptions = {
  /** How many attempts in all (3). */
  tries?: number;
  /** The longest wait, in seconds (30). */
  capSeconds?: number;
  /** Waits; a check passes its own. */
  sleep?: (ms: number) => Promise<void>;
  /** Told each wait, for the log. */
  onWait?: (seconds: number) => void;
};

/**
 * Calls `attempt` until `slowedDown` says no (it returns null), then returns that result. When it says "slow down",
 * it returns the retry-after value (or "" when there is none) and we wait. After the last try: an error.
 */
export async function withRetry<T>(attempt: () => Promise<T>, slowedDown: (r: T) => string | null, opts: RetryOptions = {}): Promise<T> {
  const { tries = 3, capSeconds = 30, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onWait } = opts;
  for (let i = 1; ; i++) {
    const r = await attempt();
    const after = slowedDown(r);
    if (after === null) return r;
    if (i >= tries) throw new Error(`still slowed down after ${tries} tries`);
    const s = waitSeconds(after || null, 1, capSeconds);
    onWait?.(s);
    await sleep(s * 1000);
  }
}
