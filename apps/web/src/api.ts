// Client for `casa serve` (spec §10.2, App. D). The token is entered once and kept for the tab.
export const tokenKey = "casa-token";
export const getToken = () => sessionStorage.getItem(tokenKey) ?? "";
export const setToken = (t: string) => sessionStorage.setItem(tokenKey, t.trim());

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
  if (!res.ok) throw new ApiError(body?.error?.code ?? "BAD_REQUEST", body?.error?.message ?? res.statusText, res.status);
  return body as T;
}

export const post = <T,>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });

export interface Identity {
  cosmos: string; evm: string; balance: string;
  pqc: { registered: boolean; matches: boolean } | null;
  window: { live: boolean; remainingBlocks: string; remainingTxs: string } | null;
  signetSource: string | null; signetHarbor: string | null;
}
export interface Exposure {
  address: string; type: string; status: "exposed" | "hidden_until_spent";
  evidence: { txid: string; reason: string }[]; utxos: { txid: string; vout: number; value: string }[]; totalSats: string;
}
export interface Keeper { name: string | null; address: string; bond: string; active: boolean; slashed: boolean; kemMatches: boolean; cardValid: boolean; link: string }
export interface PlanSummary { planId: string; createdAt: string; policy: string; triggers: string[]; demo: boolean }
export interface PlanView {
  planId: string; owner: string; state: string; policy: string; triggers: string[]; threshold: number; n: number;
  keepers: { idx: number; name: string | null; address: string; acked: boolean | null; posted: boolean; leaked: boolean; bond: string; active: boolean; link: string }[];
  sharesPosted: number; releaseNotBefore: string; lastHeartbeat: number; heartbeatPeriod: number;
  feePool: string; feePerShare: string; rungId: string; outputs: { value: string; address: string }[];
  harbor: string | null; source: string | null; outputsCommitment: string;
  execution: { txid: string | null; confirmations: number; link?: string }; demo: boolean; link: string | null;
}
export interface Rung { rungId: string; address: string; state: string; bits: number; category: string; solver: string | null; bounty: string; link: string; backup: boolean }
export interface FeedEvent {
  id: string; ts: number; source: "coalmine" | "plans" | "keepers" | "btc" | "demo"; type: string;
  status: "pending" | "verified" | "actionable" | "informational"; planId?: string; category?: string;
  data: Record<string, any>; link?: string; demo: boolean;
}

export const EXPLORER = "https://explore.qore.network";
export const MEMPOOL = "https://mempool.space/signet";
export const short = (s: string, n = 6) => (s.length > 2 * n + 3 ? `${s.slice(0, n + 2)}…${s.slice(-n)}` : s);
