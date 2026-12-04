export interface BackoffOptions {
  baseMs?: number;
  capMs?: number;
  /** 0..1 — fraction of the delay that is randomised (0.5 ⇒ delay in [0.5d, d]). */
  jitter?: number;
}

/** Exponential backoff with jitter: 0.5 s → 10 s cap by default (docs/protocol.md §4.5). */
export function backoffDelay(attempt: number, random: () => number = Math.random, opts: BackoffOptions = {}): number {
  const { baseMs = 500, capMs = 10_000, jitter = 0.5 } = opts;
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(exp * (1 - jitter + random() * jitter));
}
