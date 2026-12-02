// Shared Esplora settings and small fetch helpers (every request has a timeout).
export const esplora = {
  base: process.env.ESPLORA_URL ?? "https://mempool.space/signet/api",
  fallback: process.env.ESPLORA_FALLBACK_URL || undefined,
};
export const mempoolTx = (txid: string) => `https://mempool.space/signet/tx/${txid}`;
export const FETCH_TIMEOUT_MS = 10_000;

/** GET JSON with a 10 s timeout; null on any failure. */
export async function fetchJson<T>(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<T | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchText(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<string | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return r.ok ? await r.text() : null;
  } catch {
    return null;
  }
}

export interface BtcTxStatus {
  confirmed: boolean;
  block_height?: number;
  block_time?: number;
}

/** Signet status and confirmations of a transaction; null when Esplora doesn't know it (or is unreachable). */
export async function btcStatus(txid: string): Promise<{ status: BtcTxStatus; confirmations: number } | null> {
  if (!/^[0-9a-f]{64}$/.test(txid)) return null;
  const s = await fetchJson<BtcTxStatus>(`${esplora.base}/tx/${txid}/status`);
  if (!s) return null;
  let confirmations = 0;
  if (s.confirmed && s.block_height !== undefined) {
    const tip = await fetchText(`${esplora.base}/blocks/tip/height`);
    if (tip && /^\d+$/.test(tip.trim())) confirmations = Number(tip) - s.block_height + 1;
  }
  return { status: s, confirmations };
}
