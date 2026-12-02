// Small shared helpers: per-key async locks, fetch with a timeout, backoff, and error messages
// that are safe to log (no call arguments, which can carry a keeper's share).

const tails = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` after every earlier `withLock(key, …)` call has settled (a FIFO async mutex per key).
 * Not re-entrant: never take the same key inside `fn`.
 */
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const tail = prev.then(() => mine);
  tails.set(key, tail);
  try {
    await prev.catch(() => {});
    return await fn();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}

export const DEFAULT_TIMEOUT_MS = 10_000;

/** fetch with AbortSignal.timeout per call (an explicit signal in `init` wins). */
export function timedFetch(timeoutMs = DEFAULT_TIMEOUT_MS): (input: string, init?: RequestInit) => Promise<Response> {
  return (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(timeoutMs) });
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Exponential backoff with full jitter on the upper half: base·2^attempt, capped. */
export function jitteredBackoffMs(attempt: number, baseMs = 500, capMs = 30_000, rand: () => number = Math.random): number {
  const b = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.round(b / 2 + rand() * (b / 2));
}

/** Redacts hex runs longer than 32 bytes: calldata, shares, signatures, keys. */
export function redactLongHex(s: string): string {
  return s.replace(/(0x)?[0-9a-fA-F]{66,}/g, (m) => (m.startsWith("0x") ? "0x[redacted]" : "[redacted]"));
}

/**
 * A log-safe error message. viem errors put the call's arguments (e.g. a share) in `message`;
 * this uses `shortMessage` when there is one, redacts long hex either way, and truncates.
 */
export function safeErrorMessage(err: unknown, max = 300): string {
  const e = err as { shortMessage?: unknown; message?: unknown; name?: unknown } | null;
  const raw = typeof e?.shortMessage === "string" ? e.shortMessage : typeof e?.message === "string" ? e.message : String(err);
  const reason = revertReason(err);
  const text = reason && !raw.includes(reason) ? `${raw} (${reason})` : raw;
  return redactLongHex(text).slice(0, max);
}

/** The custom error name or revert reason of a viem contract error, when there is one. */
export function revertReason(err: unknown): string | undefined {
  const e = err as { walk?: (f: (x: unknown) => boolean) => unknown } | null;
  if (!e || typeof e.walk !== "function") return undefined;
  const r = e.walk((x) => (x as { name?: string })?.name === "ContractFunctionRevertedError") as
    | { data?: { errorName?: string }; reason?: string; signature?: string }
    | null;
  return r?.data?.errorName ?? r?.reason ?? r?.signature ?? undefined;
}
