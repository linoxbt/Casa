// Esplora client (mempool.space signet by default) and the exposure scan (spec §3.5, §7.1, §7.2, §9.5).
import { Transaction } from "bitcoinjs-lib";
import type { Hex } from "@casa/core";
import { addressToScript, classifyScript, strip0x, toHex, type ScriptType, type Utxo } from "./common.js";

export interface Esplora {
  base: string; // e.g. https://mempool.space/signet/api
  fallback?: string;
  /** Injected in tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Retries per endpoint on HTTP 429/5xx or network errors (default 4). */
  maxRetries?: number;
  /** Injected in tests to skip real waiting. */
  sleep?: (ms: number) => Promise<void>;
}

export class EsploraError extends Error {
  constructor(public status: number, public body: string, public url: string) {
    super(`Esplora ${status} on ${url}: ${body.slice(0, 200)}`);
  }
}
/** The inputs were already spent: the coins have moved (by this plan, another keeper, or someone else). */
export class AlreadyMovedError extends Error {}
/** A conflicting transaction is in the mempool. The caller must inspect it (RBF race, spec §5.8). */
export class MempoolConflictError extends Error {}

const sleepReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Exponential backoff from 1 s up to 30 s with jitter (§9.5). */
export function backoffMs(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(30_000, 1000 * 2 ** attempt);
  return Math.round(base / 2 + rand() * (base / 2));
}

async function request(e: Esplora, path: string, init?: RequestInit): Promise<Response> {
  const f = e.fetch ?? fetch;
  const sleep = e.sleep ?? sleepReal;
  const retries = e.maxRetries ?? 4;
  let last: unknown;
  for (const base of [e.base, e.fallback].filter((b): b is string => !!b)) {
    const url = base.replace(/\/$/, "") + path;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await f(url, init);
        if (res.status === 429 || res.status >= 500) {
          last = new EsploraError(res.status, await res.text(), url);
        } else {
          return res;
        }
      } catch (err) {
        last = err;
      }
      if (attempt < retries) await sleep(backoffMs(attempt));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

async function getJson<T>(e: Esplora, path: string): Promise<T> {
  const res = await request(e, path);
  const body = await res.text();
  if (!res.ok) throw new EsploraError(res.status, body, path);
  return JSON.parse(body) as T;
}

// ---------------- Esplora JSON shapes (subset) ----------------

export interface EsploraPrevout {
  scriptpubkey: string;
  scriptpubkey_address?: string;
  value: number;
}
export interface EsploraTx {
  txid: string;
  vin: { txid: string; vout: number; prevout: EsploraPrevout | null; witness?: string[]; scriptsig?: string }[];
  vout: { scriptpubkey: string; scriptpubkey_address?: string; value: number }[];
  status: { confirmed: boolean; block_height?: number };
}
export interface EsploraUtxo {
  txid: string;
  vout: number;
  value: number;
  status: { confirmed: boolean; block_height?: number };
}

// ---------------- exposure scan (§7.1) ----------------

export type ExposureStatus = "exposed" | "hidden_until_spent";
export interface ExposureReport {
  address: string;
  type: Exclude<ScriptType, "unknown">;
  status: ExposureStatus;
  evidence: { txid: string; reason: string }[];
  utxos: Utxo[];
  totalSats: bigint;
}

/** Pure classification from an address and its transaction history (testable offline). */
export function classifyExposure(address: string, txs: EsploraTx[]): Pick<ExposureReport, "type" | "status" | "evidence"> {
  const type = classifyScript(addressToScript(address));
  if (type === "unknown" || type === "p2pk") throw new Error(`unsupported address type for ${address}`);
  const evidence: { txid: string; reason: string }[] = [];
  if (type === "p2tr") {
    evidence.push({ txid: "", reason: "Taproot output key is in the locking script (tweaked, but still breakable by Shor's algorithm)" });
  }
  for (const tx of txs) {
    if (tx.vin.some((i) => i.prevout?.scriptpubkey_address === address)) {
      const where = type === "p2wpkh" || type === "p2wsh" || type === "p2tr" ? "witness" : "scriptSig";
      const what = type === "p2sh" || type === "p2wsh" ? "script and public keys" : "public key";
      evidence.push({ txid: tx.txid, reason: `${what} revealed in the ${where} when this address was spent from` });
    }
  }
  return { type, status: evidence.length > 0 ? "exposed" : "hidden_until_spent", evidence };
}

/** Classifies a raw locking script, which is how a P2PK output (no address) is detected. */
export function classifyLockingScript(script: Hex): { type: ScriptType; exposedInScript: boolean } {
  const type = classifyScript(Uint8Array.from(Buffer.from(strip0x(script), "hex")));
  return { type, exposedInScript: type === "p2pk" || type === "p2tr" };
}

/** All transactions of an address: mempool + confirmed, paging through /txs/chain/:last. */
export async function addressTxs(address: string, e: Esplora, maxPages = 20): Promise<EsploraTx[]> {
  const all: EsploraTx[] = await getJson<EsploraTx[]>(e, `/address/${address}/txs`);
  let confirmed = all.filter((t) => t.status.confirmed);
  for (let page = 1; page < maxPages && confirmed.length > 0 && confirmed.length % 25 === 0; page++) {
    const last = confirmed[confirmed.length - 1]!.txid;
    const more = await getJson<EsploraTx[]>(e, `/address/${address}/txs/chain/${last}`);
    if (more.length === 0) break;
    all.push(...more);
    confirmed = more;
  }
  return all;
}

export async function addressUtxos(address: string, e: Esplora): Promise<Utxo[]> {
  const script = toHex(addressToScript(address));
  const raw = await getJson<EsploraUtxo[]>(e, `/address/${address}/utxo`);
  return raw
    .map((u) => ({ txid: u.txid, vout: u.vout, value: BigInt(u.value), script }))
    .sort((a, b) => (a.txid === b.txid ? a.vout - b.vout : a.txid < b.txid ? -1 : 1));
}

/** §7.1 exposure report. The wording is "exposed", never "compromised" (§1.3.5). */
export async function scanAddress(address: string, e: Esplora): Promise<ExposureReport> {
  const [txs, utxos] = await Promise.all([addressTxs(address, e), addressUtxos(address, e)]);
  const c = classifyExposure(address, txs);
  return { address, ...c, utxos, totalSats: utxos.reduce((s, u) => s + u.value, 0n) };
}

// ---------------- harbor (§7.2) ----------------

export async function checkHarbor(address: string, sources: string[], e: Esplora): Promise<{ ok: boolean; reasons: string[] }> {
  const reasons: string[] = [];
  let type: ScriptType = "unknown";
  try {
    type = classifyScript(addressToScript(address));
  } catch {
    reasons.push("not a valid signet address");
  }
  if (type !== "p2wpkh" && reasons.length === 0) {
    reasons.push(type === "p2tr" ? "P2TR harbors expose their key on receipt; use P2WPKH" : "harbor must be P2WPKH (tb1q…)");
  }
  if (sources.includes(address)) reasons.push("harbor must differ from every source address");
  if (reasons.length === 0) {
    const txs = await getJson<EsploraTx[]>(e, `/address/${address}/txs`);
    if (txs.length > 0) reasons.push(`address has ${txs.length} transaction(s) of history; use a fresh key`);
  }
  return { ok: reasons.length === 0, reasons };
}

// ---------------- fees, spends, broadcast, status (§7.4) ----------------

/** max(fastestFee, floor) × multiplier. Falls back to /fee-estimates on plain Esplora servers. */
export async function recommendedFeeRate(e: Esplora, floor = 2, multiplier = 2): Promise<number> {
  let fastest: number;
  const res = await request(e, "/v1/fees/recommended");
  if (res.ok) {
    fastest = Number((JSON.parse(await res.text()) as { fastestFee: number }).fastestFee);
  } else {
    const est = await getJson<Record<string, number>>(e, "/fee-estimates");
    fastest = Number(est["1"] ?? Math.max(...Object.values(est)));
  }
  if (!Number.isFinite(fastest) || fastest <= 0) fastest = floor;
  return Math.max(fastest, floor) * multiplier;
}

export async function inputsUnspent(prevouts: { txid: string; vout: number }[], e: Esplora): Promise<boolean> {
  for (const p of prevouts) {
    const s = await getJson<{ spent: boolean }>(e, `/tx/${p.txid}/outspend/${p.vout}`);
    if (s.spent) return false;
  }
  return true;
}

/**
 * POST /tx. "Already known" counts as success. Spent inputs raise AlreadyMovedError and a mempool
 * conflict raises MempoolConflictError, so the keeper can tell "done" from "racing" (§9.5).
 */
export async function broadcast(txHex: Hex, e: Esplora): Promise<string> {
  const raw = strip0x(txHex);
  const txid = Transaction.fromHex(raw).getId();
  const res = await request(e, "/tx", { method: "POST", body: raw, headers: { "content-type": "text/plain" } });
  const body = (await res.text()).trim();
  if (res.ok) {
    if (body !== txid) throw new Error(`Esplora returned txid ${body}, expected ${txid}`);
    return txid;
  }
  if (/already in (the )?(mempool|block ?chain)|txn-already-known|txn-already-in-mempool|already have transaction/i.test(body)) {
    return txid;
  }
  if (/missing ?inputs|missingorspent|inputs-missing/i.test(body)) throw new AlreadyMovedError(body);
  if (/mempool-conflict|insufficient fee|rejecting replacement/i.test(body)) throw new MempoolConflictError(body);
  throw new EsploraError(res.status, body, "/tx");
}

export async function txStatus(txid: string, e: Esplora): Promise<{ confirmed: boolean; blockHeight?: number }> {
  const s = await getJson<{ confirmed: boolean; block_height?: number }>(e, `/tx/${txid}/status`);
  return { confirmed: s.confirmed, blockHeight: s.block_height };
}

export async function tipHeight(e: Esplora): Promise<number> {
  const res = await request(e, "/blocks/tip/height");
  const body = await res.text();
  if (!res.ok) throw new EsploraError(res.status, body, "/blocks/tip/height");
  return Number(body);
}
