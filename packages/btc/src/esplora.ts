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
  /** Per-attempt request timeout in ms (default 10 s). */
  timeoutMs?: number;
}

/** Highest fee rate any Casa helper will use or accept (sat/vB). Above it a bug or a hostile fee API is burning coins. */
export const MAX_FEE_RATE_SAT_VB = 500;
/** Valid range for BTC_EVAC_MULTIPLIER (the multiplier over the recommended fee rate). */
export const MIN_FEE_MULTIPLIER = 1;
export const MAX_FEE_MULTIPLIER = 5;

/** Raised before any network request when an address isn't a valid signet address. */
export class InvalidAddressError extends Error {}

export class EsploraError extends Error {
  constructor(public status: number, public body: string, public url: string) {
    super(`Esplora ${status} on ${url}: ${body.slice(0, 200)}`);
  }
}
/** The inputs were already spent: the coins have moved (by this plan, another keeper, or someone else). */
export class AlreadyMovedError extends Error {}
/** A conflicting transaction is in the mempool. The caller must inspect it (RBF race, spec §5.8). */
export class MempoolConflictError extends Error {}

/** encodeURIComponent for one path segment (addresses and txids come from users and bundles). */
const seg = (x: string | number) => encodeURIComponent(String(x));
const TXID_RE = /^[0-9a-fA-F]{64}$/;
function assertTxid(txid: string): void {
  if (typeof txid !== "string" || !TXID_RE.test(txid)) throw new Error("not a 32-byte hex txid");
}

/** Validates a signet address before any request is made with it. Returns its locking script. */
export function validateAddress(address: string): Uint8Array {
  if (typeof address !== "string" || address.length === 0 || address.length > 100) throw new InvalidAddressError("not a valid signet address");
  try {
    return addressToScript(address);
  } catch {
    throw new InvalidAddressError(`not a valid signet address: ${address.slice(0, 64)}`);
  }
}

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
        const res = await f(url, { ...init, signal: AbortSignal.timeout(e.timeoutMs ?? 10_000) });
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

/**
 * "incomplete": the history scan hit its page cap before reaching the end, and nothing seen so
 * far proves exposure. It must never be shown as hidden.
 */
export type ExposureStatus = "exposed" | "hidden_until_spent" | "incomplete";
export interface ExposureReport {
  address: string;
  type: Exclude<ScriptType, "unknown">;
  status: ExposureStatus;
  evidence: { txid: string; reason: string }[];
  /** Confirmed UTXOs only (the ones a plan may pre-sign). */
  utxos: Utxo[];
  totalSats: bigint;
  /** Sats in unconfirmed UTXOs, not included in `utxos`/`totalSats`. */
  unconfirmedSats?: bigint;
  /** True when the history scan stopped at its page cap: absence of evidence proves nothing. */
  incomplete?: boolean;
}

function prevoutScriptHex(p: EsploraPrevout | null | undefined): string | null {
  if (!p) return null;
  if (typeof p.scriptpubkey === "string" && p.scriptpubkey.length > 0) return p.scriptpubkey.toLowerCase();
  if (typeof p.scriptpubkey_address === "string" && p.scriptpubkey_address.length > 0) {
    try {
      return toHex(addressToScript(p.scriptpubkey_address)).slice(2);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Pure classification from an address and its transaction history (testable offline). Inputs are
 * matched by locking script, not by address string, so an uppercase bech32 address (or any other
 * spelling of the same script) still finds its spends. Pass `complete: false` when the history was
 * cut short: then a lack of evidence yields "incomplete", never "hidden_until_spent".
 */
export function classifyExposure(
  address: string,
  txs: EsploraTx[],
  opts: { complete?: boolean } = {},
): Pick<ExposureReport, "type" | "status" | "evidence"> & { incomplete?: boolean } {
  const script = validateAddress(address);
  const scriptHex = toHex(script).slice(2);
  const type = classifyScript(script);
  if (type === "unknown" || type === "p2pk") throw new Error(`unsupported address type for ${address}`);
  const evidence: { txid: string; reason: string }[] = [];
  if (type === "p2tr") {
    evidence.push({ txid: "", reason: "Taproot output key is in the locking script (tweaked, but still breakable by Shor's algorithm)" });
  }
  for (const tx of txs) {
    if (tx.vin.some((i) => prevoutScriptHex(i.prevout) === scriptHex)) {
      const where = type === "p2wpkh" || type === "p2wsh" || type === "p2tr" ? "witness" : "scriptSig";
      const what = type === "p2sh" || type === "p2wsh" ? "script and public keys" : "public key";
      evidence.push({ txid: tx.txid, reason: `${what} revealed in the ${where} when this address was spent from` });
    }
  }
  const complete = opts.complete ?? true;
  const status: ExposureStatus = evidence.length > 0 ? "exposed" : complete ? "hidden_until_spent" : "incomplete";
  return complete ? { type, status, evidence } : { type, status, evidence, incomplete: true };
}

/** Classifies a raw locking script, which is how a P2PK output (no address) is detected. */
export function classifyLockingScript(script: Hex): { type: ScriptType; exposedInScript: boolean } {
  const type = classifyScript(Uint8Array.from(Buffer.from(strip0x(script), "hex")));
  return { type, exposedInScript: type === "p2pk" || type === "p2tr" };
}

/**
 * All transactions of an address: mempool + confirmed, paging through /txs/chain/:last until an
 * empty page. `complete` is false when `maxPages` was reached first.
 */
export async function addressTxsPaged(address: string, e: Esplora, maxPages = 200): Promise<{ txs: EsploraTx[]; complete: boolean }> {
  validateAddress(address);
  const a = seg(address);
  const all: EsploraTx[] = await getJson<EsploraTx[]>(e, `/address/${a}/txs`);
  let confirmed = all.filter((t) => t.status?.confirmed);
  const seen = new Set(all.map((t) => t.txid));
  for (let page = 1; confirmed.length > 0; page++) {
    if (page >= maxPages) return { txs: all, complete: false };
    const last = confirmed[confirmed.length - 1]!.txid;
    assertTxid(last);
    const more = await getJson<EsploraTx[]>(e, `/address/${a}/txs/chain/${seg(last)}`);
    const fresh = more.filter((t) => !seen.has(t.txid));
    if (fresh.length === 0) break;
    for (const t of fresh) seen.add(t.txid);
    all.push(...fresh);
    confirmed = fresh;
  }
  return { txs: all, complete: true };
}

/** All transactions of an address (see addressTxsPaged). Throws if the page cap is hit. */
export async function addressTxs(address: string, e: Esplora, maxPages = 200): Promise<EsploraTx[]> {
  const r = await addressTxsPaged(address, e, maxPages);
  if (!r.complete) throw new Error(`address history longer than ${maxPages} pages`);
  return r.txs;
}

async function utxosSplit(address: string, e: Esplora): Promise<{ confirmed: Utxo[]; unconfirmed: Utxo[] }> {
  const script = toHex(validateAddress(address));
  const raw = await getJson<EsploraUtxo[]>(e, `/address/${seg(address)}/utxo`);
  const conv = (u: EsploraUtxo): Utxo => ({ txid: u.txid, vout: u.vout, value: BigInt(u.value), script });
  const sort = (xs: Utxo[]) => xs.sort((a, b) => (a.txid === b.txid ? a.vout - b.vout : a.txid < b.txid ? -1 : 1));
  return {
    confirmed: sort(raw.filter((u) => u.status?.confirmed === true).map(conv)),
    unconfirmed: sort(raw.filter((u) => u.status?.confirmed !== true).map(conv)),
  };
}

/**
 * UTXOs of an address. By default only confirmed ones: a plan must never pre-sign, and a keeper
 * must never pay fees from, an output that can still be double-spent or evicted. Pass
 * `{ confirmedOnly: false }` for the old behaviour (everything Esplora knows, mempool included).
 */
export async function addressUtxos(address: string, e: Esplora, opts: { confirmedOnly?: boolean } = {}): Promise<Utxo[]> {
  const { confirmed, unconfirmed } = await utxosSplit(address, e);
  if (opts.confirmedOnly ?? true) return confirmed;
  return [...confirmed, ...unconfirmed].sort((a, b) => (a.txid === b.txid ? a.vout - b.vout : a.txid < b.txid ? -1 : 1));
}

/** §7.1 exposure report. The wording is "exposed", never "compromised" (§1.3.5). */
export async function scanAddress(address: string, e: Esplora, opts: { maxPages?: number } = {}): Promise<ExposureReport> {
  validateAddress(address);
  const [hist, u] = await Promise.all([addressTxsPaged(address, e, opts.maxPages), utxosSplit(address, e)]);
  const c = classifyExposure(address, hist.txs, { complete: hist.complete });
  return {
    address,
    ...c,
    utxos: u.confirmed,
    totalSats: u.confirmed.reduce((s, x) => s + x.value, 0n),
    unconfirmedSats: u.unconfirmed.reduce((s, x) => s + x.value, 0n),
  };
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
    const txs = await getJson<EsploraTx[]>(e, `/address/${seg(address)}/txs`);
    if (txs.length > 0) reasons.push(`address has ${txs.length} transaction(s) of history; use a fresh key`);
  }
  return { ok: reasons.length === 0, reasons };
}

// ---------------- fees, spends, broadcast, status (§7.4) ----------------

/**
 * Parses a fee multiplier (e.g. $BTC_EVAC_MULTIPLIER). Undefined or empty gives `fallback`; anything
 * else must be a finite number in [1, 5], or this throws.
 */
export function parseFeeMultiplier(raw: string | number | undefined, fallback = 2): number {
  if (raw === undefined || raw === "") return fallback;
  const m = Number(raw);
  if (!Number.isFinite(m) || m < MIN_FEE_MULTIPLIER || m > MAX_FEE_MULTIPLIER) {
    throw new Error(`fee multiplier must be between ${MIN_FEE_MULTIPLIER} and ${MAX_FEE_MULTIPLIER}`);
  }
  return m;
}

/** Clamps a fee rate to [1, MAX_FEE_RATE_SAT_VB]. Non-finite input becomes the floor of 1. */
export function capFeeRate(rate: number): number {
  if (!Number.isFinite(rate) || rate < 1) return 1;
  return Math.min(rate, MAX_FEE_RATE_SAT_VB);
}

/**
 * min(max(fastestFee, floor) × multiplier, 500 sat/vB). Falls back to /fee-estimates on plain
 * Esplora servers. The multiplier must be in [1, 5] and the floor in [1, 500]; the cap stops a
 * hostile or broken fee API from making a keeper burn its fee UTXO.
 */
export async function recommendedFeeRate(e: Esplora, floor = 2, multiplier = 2): Promise<number> {
  const mult = parseFeeMultiplier(multiplier);
  if (!Number.isFinite(floor) || floor < 1 || floor > MAX_FEE_RATE_SAT_VB) throw new Error(`fee floor must be between 1 and ${MAX_FEE_RATE_SAT_VB} sat/vB`);
  let fastest: number;
  const res = await request(e, "/v1/fees/recommended");
  if (res.ok) {
    fastest = Number((JSON.parse(await res.text()) as { fastestFee: number }).fastestFee);
  } else {
    const est = await getJson<Record<string, number>>(e, "/fee-estimates");
    fastest = Number(est["1"] ?? Math.max(...Object.values(est)));
  }
  if (!Number.isFinite(fastest) || fastest <= 0) fastest = floor;
  return capFeeRate(Math.max(fastest, floor) * mult);
}

/**
 * Fee rate for an owner revocation: twice what an evacuation would use (capped), so a revocation
 * can replace a pending evacuation under BIP-125 (higher rate and higher absolute fee).
 */
export async function revocationFeeRate(e: Esplora, floor = 2, multiplier = 2): Promise<number> {
  return capFeeRate((await recommendedFeeRate(e, floor, multiplier)) * 2);
}

export interface Outspend {
  spent: boolean;
  txid?: string;
  vin?: number;
  status?: { confirmed: boolean; block_height?: number };
}

/** Whether an outpoint is spent (mempool included) and, if so, by which transaction. */
export async function outspend(p: { txid: string; vout: number }, e: Esplora): Promise<Outspend> {
  assertTxid(p.txid);
  if (!Number.isInteger(p.vout) || p.vout < 0) throw new Error("bad vout");
  return getJson<Outspend>(e, `/tx/${seg(p.txid)}/outspend/${seg(p.vout)}`);
}

export async function inputsUnspent(prevouts: { txid: string; vout: number }[], e: Esplora): Promise<boolean> {
  for (const p of prevouts) {
    if ((await outspend(p, e)).spent) return false;
  }
  return true;
}

export async function getTx(txid: string, e: Esplora): Promise<EsploraTx> {
  assertTxid(txid);
  return getJson<EsploraTx>(e, `/tx/${seg(txid)}`);
}

/**
 * Whether a transaction that spends some of a plan's source outpoints honours the plan: every
 * input j that spends source outpoint i must sit next to output j paying exactly committed output
 * i (the SIGHASH_SINGLE|ANYONECANPAY pairing). Anything else (a SIGHASH_ALL sweep, a revocation,
 * a theft) means the source was spent elsewhere.
 */
export function spendHonoursBundle(
  tx: EsploraTx,
  sourceOutpoints: { txid: string; vout: number }[],
  committedOutputs: { script: string; value: bigint }[],
): boolean {
  let touched = false;
  for (let j = 0; j < tx.vin.length; j++) {
    const vin = tx.vin[j]!;
    const i = sourceOutpoints.findIndex((o) => o.txid.toLowerCase() === vin.txid.toLowerCase() && o.vout === vin.vout);
    if (i < 0) continue;
    touched = true;
    const want = committedOutputs[i];
    const got = tx.vout[j];
    if (!want || !got) return false;
    if (strip0x(want.script).toLowerCase() !== String(got.scriptpubkey).toLowerCase()) return false;
    if (BigInt(got.value) !== want.value) return false;
  }
  return touched;
}

export type SpendCheck =
  | { kind: "unspent" }
  /** Spent by transactions that pay the committed outputs (this plan, another keeper). */
  | { kind: "evacuated"; txids: string[] }
  /** At least one source outpoint was spent by a transaction that doesn't pay the committed outputs. */
  | { kind: "spent-elsewhere"; txid: string };

/**
 * Looks up who spent each source outpoint and compares those spends to the committed outputs
 * (keeper theft detection, §9.5). `unspent[i]` tells which pairs are still evacuable.
 */
export async function checkSourceSpends(
  sourceOutpoints: { txid: string; vout: number }[],
  committedOutputs: { script: string; value: bigint }[],
  e: Esplora,
): Promise<{ unspent: boolean[]; result: SpendCheck }> {
  const outs = await Promise.all(sourceOutpoints.map((o) => outspend(o, e)));
  const unspent = outs.map((o) => !o.spent);
  const spenders = [...new Set(outs.filter((o) => o.spent && o.txid).map((o) => o.txid!))];
  if (outs.some((o) => o.spent && !o.txid)) throw new Error("Esplora reported a spent source outpoint without its spending txid");
  for (const txid of spenders) {
    const tx = await getTx(txid, e);
    if (!spendHonoursBundle(tx, sourceOutpoints, committedOutputs)) return { unspent, result: { kind: "spent-elsewhere", txid } };
  }
  if (spenders.length === 0) return { unspent, result: { kind: "unspent" } };
  return { unspent, result: { kind: "evacuated", txids: spenders } };
}

/**
 * After a "missing inputs" refusal: which input was missing? Re-checks the user (source)
 * outpoints separately from the keeper's fee outpoint. "user" means at least one source outpoint
 * is spent (the coins moved); "fee" means only the fee outpoint is gone (retry with another fee
 * UTXO); "unknown" means everything looks unspent (an indexer lag: retry later).
 */
export async function classifyMissingInputs(
  userOutpoints: { txid: string; vout: number }[],
  feeOutpoint: { txid: string; vout: number },
  e: Esplora,
): Promise<"user" | "fee" | "unknown"> {
  for (const o of userOutpoints) if ((await outspend(o, e)).spent) return "user";
  const fee = await outspend(feeOutpoint, e).catch(() => null);
  if (!fee || fee.spent) return "fee";
  // The fee outpoint may simply not exist (an unconfirmed parent that was evicted).
  const parent = await getTx(feeOutpoint.txid, e).catch(() => null);
  if (!parent || !parent.vout[feeOutpoint.vout]) return "fee";
  return "unknown";
}

/**
 * POST /tx. "Already known" (in the mempool, in a block, or its outputs already in the UTXO set)
 * counts as success. Missing/spent inputs raise AlreadyMovedError (use classifyMissingInputs to
 * tell a spent source from a spent fee input) and a mempool conflict raises MempoolConflictError,
 * so the keeper can tell "done" from "racing" (§9.5).
 */
export async function broadcast(txHex: Hex, e: Esplora): Promise<string> {
  const raw = strip0x(txHex);
  const txid = Transaction.fromHex(raw).getId();
  const res = await request(e, "/tx", { method: "POST", body: raw, headers: { "content-type": "text/plain" } });
  const body = (await res.text()).trim();
  if (res.ok) {
    if (body !== txid) throw new Error(`Esplora returned txid ${body.slice(0, 80)}, expected ${txid}`);
    return txid;
  }
  if (/already in (the )?(mempool|block ?chain)|outputs already in (the )?utxo set|txn-already-known|txn-already-in-mempool|already have transaction/i.test(body)) {
    return txid;
  }
  if (/missing ?inputs|missingorspent|inputs-missing/i.test(body)) throw new AlreadyMovedError(body.slice(0, 300));
  if (/mempool-conflict|insufficient fee|rejecting replacement/i.test(body)) throw new MempoolConflictError(body.slice(0, 300));
  throw new EsploraError(res.status, body, "/tx");
}

export async function txStatus(txid: string, e: Esplora): Promise<{ confirmed: boolean; blockHeight?: number }> {
  assertTxid(txid);
  const s = await getJson<{ confirmed: boolean; block_height?: number }>(e, `/tx/${seg(txid)}/status`);
  return { confirmed: s.confirmed, blockHeight: s.block_height };
}

export async function tipHeight(e: Esplora): Promise<number> {
  const res = await request(e, "/blocks/tip/height");
  const body = await res.text();
  if (!res.ok) throw new EsploraError(res.status, body, "/blocks/tip/height");
  return Number(body);
}
