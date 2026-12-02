// Client for `casa serve` (spec §10.2, App. D). The token is entered once and kept for the tab.
export const tokenKey = "casa-token";
export const getToken = () => sessionStorage.getItem(tokenKey) ?? "";
export const setToken = (t: string) => sessionStorage.setItem(tokenKey, t.trim());
export const clearToken = () => sessionStorage.removeItem(tokenKey);
/** Fired on window when the server answers 401: the app drops the token and shows the token gate. */
export const UNAUTHORIZED_EVENT = "casa:unauthorized";

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${getToken()}`, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) {
    // Missing or wrong token (older servers answer with code BAD_REQUEST): forget it and re-ask.
    clearToken();
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    throw new ApiError("UNAUTHORIZED", body?.error?.message ?? "the token was refused", 401);
  }
  if (!res.ok) throw new ApiError(body?.error?.code ?? "BAD_REQUEST", body?.error?.message ?? res.statusText, res.status);
  return body as T;
}

/** Checks a candidate token against GET /api/identity before it is stored. */
export async function checkToken(t: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const res = await fetch("/api/identity", { headers: { authorization: `Bearer ${t.trim()}` } });
    if (res.ok) return { ok: true };
    if (res.status === 401) return { ok: false, message: "That token was refused. Copy it again from the casa serve output." };
    return { ok: false, message: `casa serve answered HTTP ${res.status}.` };
  } catch {
    return { ok: false, message: "casa serve is not reachable." };
  }
}

export const post = <T,>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });

export interface Identity {
  cosmos: string; evm: string; balance: string;
  pqc: { registered: boolean; matches: boolean } | null;
  window: { live: boolean; remainingBlocks: string; remainingTxs: string } | null;
  signetSource: string | null; signetHarbor: string | null;
  /** The read-only preview hides the harbor until a plan is released. */
  harborHidden?: boolean;
  /** Deployed protocol parameters (QOR). */
  params?: { minBondQor: string; minFeePerShareQor: string };
}
export interface Exposure {
  address: string; type: string; status: "exposed" | "hidden_until_spent";
  evidence: { txid: string; reason: string }[]; utxos: { txid: string; vout: number; value: string }[]; totalSats: string;
}
export interface Keeper { name: string | null; address: string; bond: string; active: boolean; slashed: boolean; kemMatches: boolean; cardValid: boolean; link: string }
export interface PlanSummary { planId: string; createdAt: string; policy: string; triggers: string[]; demo: boolean }
export interface PlanView {
  planId: string; owner: string; state: string; policy: string; triggers: string[]; threshold: number; n: number;
  keepers: { idx: number; name: string | null; address: string; acked?: boolean | null; posted: boolean; leaked: boolean; bond: string; active: boolean; link: string }[];
  sharesPosted: number; releaseNotBefore: string; lastHeartbeat: number; heartbeatPeriod: number;
  feePool: string; feePerShare: string; rungId: string; outputs: { value: string; address: string }[];
  harbor: string | null; source: string | null; outputsCommitment: string;
  execution: { txid: string | null; confirmations: number; link?: string; alreadyMoved?: boolean }; demo: boolean; link: string | null;
  /** Read-only preview: "bundle" when rebuilt from the released bundle, "btc-tx" when read back from the tx. */
  outputsSource?: "bundle" | "btc-tx" | string;
  /** Local server only: the owner's revocation of this plan, if any. */
  revocation?: { txid: string; confirmedAt?: string; link?: string } | null;
}
/** Result of an owner action (panic, approve, cancel, heartbeat). */
export interface ActionResult { txHash?: string; messageHex?: string; signatureBytes?: number; link?: string }
/** Result of a revoke: broadcast on signet, final only once it confirms. Older servers: { revoked, txid, link }. */
export interface RevokeResult { status?: "broadcast"; revoked?: boolean; reason?: string; txid?: string; inputs?: unknown; link?: string }
export interface Rung { rungId: string; address: string; state: string; bits: number; category: string; solver: string | null; bounty: string; link: string; backup: boolean }
export interface FeedEvent {
  id: string; ts: number; source: "coalmine" | "plans" | "keepers" | "btc" | "demo"; type: string;
  status: "pending" | "verified" | "actionable" | "informational"; planId?: string; category?: string;
  data: Record<string, any>; link?: string; demo: boolean;
}

export const EXPLORER = "https://explore.qore.network";
export const MEMPOOL = "https://mempool.space/signet";
export const short = (s: string, n = 6) => (s.length > 2 * n + 3 ? `${s.slice(0, n + 2)}…${s.slice(-n)}` : s);
