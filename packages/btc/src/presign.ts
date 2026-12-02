// Pre-signed evacuation transactions (spec §7.3–§7.5).
//
// Each user input i is paired with output i (same value, to the harbor) and signed with
// SIGHASH_SINGLE|ANYONECANPAY. That signature commits to input i and output i only, so a keeper can
// append its own fee input and change output later, but can't change any user output.
import { Transaction, script as bscript } from "bitcoinjs-lib";
import { outputsCommitment, type BtcOutput, type Hex } from "@casa/core";
import {
  MAX_STANDARD_WEIGHT,
  MAX_USER_INPUTS,
  RBF_SEQUENCE,
  SIGHASH_ALL,
  SIGHASH_SINGLE_ACP,
  addressToScript,
  bytesEqual,
  classifyScript,
  dustThreshold,
  ecc,
  fromHex,
  p2wpkhScript,
  p2wpkhScriptCode,
  scriptToAddress,
  strip0x,
  toHex,
  type ECPairInterface,
  type Utxo,
} from "./common.js";
import { MAX_FEE_RATE_SAT_VB } from "./esplora.js";

export class OutputsMismatchError extends Error {}

/** Highest fee rate accepted by attachFeeAndFinalize / buildRevocation (sat/vB). */
export const MAX_FEE_RATE = MAX_FEE_RATE_SAT_VB;
/** A revocation pays at least this much in absolute fee, so it can replace a pending evacuation. */
export const MIN_REVOCATION_FEE_SATS = 500n;

function parseTx(hex: string): Transaction {
  return Transaction.fromHex(strip0x(hex));
}

function txidToHash(txid: string): Uint8Array {
  if (!/^[0-9a-fA-F]{64}$/.test(txid)) throw new Error(`bad txid ${txid}`);
  return fromHex(txid).reverse();
}

/** Harbor rule (§7.2): P2WPKH only. P2TR exposes its key on receipt. */
export function harborScript(harbor: string): Uint8Array {
  const s = addressToScript(harbor);
  if (classifyScript(s) !== "p2wpkh") throw new Error("harbor must be a P2WPKH (tb1q…) address");
  return s;
}

/**
 * Owner side. Builds the partial transaction: output i = full value of input i, to the harbor;
 * input i signed with SIGHASH_SINGLE|ANYONECANPAY. The user pays no fee.
 */
export function presign(o: { utxos: Utxo[]; srcKey: ECPairInterface; harbor: string }): {
  partialTxHex: Hex;
  prevouts: BtcOutput[];
  outputs: BtcOutput[];
} {
  const { utxos, srcKey } = o;
  if (utxos.length === 0) throw new Error("no UTXOs to evacuate");
  if (utxos.length > MAX_USER_INPUTS) throw new Error(`at most ${MAX_USER_INPUTS} UTXOs per plan`);
  const srcScript = p2wpkhScript(srcKey.publicKey);
  const harbor = harborScript(o.harbor);
  if (bytesEqual(harbor, srcScript)) throw new Error("harbor must differ from the source address");
  const seen = new Set<string>();
  for (const u of utxos) {
    if (!bytesEqual(fromHex(u.script), srcScript)) {
      throw new Error(`UTXO ${u.txid}:${u.vout} is not locked to the source key (P2WPKH only in the MVP)`);
    }
    if (u.value < dustThreshold(harbor)) throw new Error(`UTXO ${u.txid}:${u.vout} is below the dust limit`);
    const k = `${u.txid}:${u.vout}`;
    if (seen.has(k)) throw new Error(`duplicate UTXO ${k}`);
    seen.add(k);
  }

  const tx = new Transaction();
  tx.version = 2;
  tx.locktime = 0;
  utxos.forEach((u) => {
    tx.addInput(txidToHash(u.txid), u.vout, RBF_SEQUENCE);
    tx.addOutput(harbor, u.value);
  });
  const scriptCode = p2wpkhScriptCode(srcKey.publicKey);
  utxos.forEach((u, i) => {
    const hash = tx.hashForWitnessV0(i, scriptCode, u.value, SIGHASH_SINGLE_ACP);
    tx.setWitness(i, [bscript.signature.encode(srcKey.sign(hash), SIGHASH_SINGLE_ACP), srcKey.publicKey]);
  });

  return {
    partialTxHex: toHex(tx.toBuffer()),
    prevouts: utxos.map((u) => ({ script: toHex(srcScript), value: u.value })),
    outputs: utxos.map((u) => ({ script: toHex(harbor), value: u.value })),
  };
}

/** The user outputs 0..k-1 of a (partial or final) transaction. */
export function userOutputs(txHex: string, userInputs: number): BtcOutput[] {
  const tx = parseTx(txHex);
  if (tx.outs.length < userInputs) throw new Error("fewer outputs than user inputs");
  return tx.outs.slice(0, userInputs).map((o) => ({ script: toHex(o.script), value: o.value }));
}

/** The outpoints the user inputs spend, for the "still unspent" check (§7.4 step 2). */
export function userOutpoints(txHex: string, userInputs?: number): { txid: string; vout: number }[] {
  const tx = parseTx(txHex);
  return tx.ins.slice(0, userInputs ?? tx.ins.length).map((i) => ({
    txid: toHex(Uint8Array.from(i.hash).reverse()).slice(2),
    vout: i.index,
  }));
}

/** B4: refuses unless outputs 0..k-1 hash to the on-chain outputsCommitment. */
export function assertOutputsCommitment(txHex: string, userInputs: number, expected: Hex): void {
  const got = outputsCommitment(userOutputs(txHex, userInputs));
  if (got.toLowerCase() !== expected.toLowerCase()) {
    throw new OutputsMismatchError(`outputs commitment mismatch: bundle ${got}, chain ${expected}`);
  }
}

/** B1: output i pays input i's full value to one harbor, for every user input. */
export function checkPairing(txHex: string, prevouts: BtcOutput[], harbor: string): void {
  const tx = parseTx(txHex);
  const h = harborScript(harbor);
  if (tx.ins.length < prevouts.length || tx.outs.length < prevouts.length) throw new Error("tx shorter than plan");
  prevouts.forEach((p, i) => {
    const out = tx.outs[i]!;
    if (!bytesEqual(out.script, h)) throw new Error(`output ${i} doesn't pay the harbor`);
    if (out.value !== p.value) throw new Error(`output ${i} value ${out.value} != input value ${p.value}`);
  });
}

/**
 * Bundle harbor rule (§7.2, keeper side): the harbor is a valid P2WPKH signet address, every
 * committed output pays exactly its script, and the partial tx pairs output i with input i's value
 * to that harbor, with version 2, locktime 0 and RBF sequences on every user input.
 */
export function checkBundleHarbor(btc: { partialTxHex: string; prevouts: BtcOutput[]; outputs: BtcOutput[]; harbor: string }): void {
  const h = harborScript(btc.harbor);
  if (btc.outputs.length !== btc.prevouts.length) throw new Error("one committed output per user input");
  btc.outputs.forEach((out, i) => {
    if (!bytesEqual(fromHex(out.script), h)) throw new Error(`committed output ${i} doesn't pay the harbor`);
  });
  const tx = parseTx(btc.partialTxHex);
  if (tx.version !== 2) throw new Error("partial tx must be version 2");
  if (tx.locktime !== 0) throw new Error("partial tx must have locktime 0");
  if (tx.ins.length !== btc.prevouts.length || tx.outs.length !== btc.prevouts.length) throw new Error("partial tx must have exactly k user pairs");
  if (tx.ins.some((i) => i.sequence !== RBF_SEQUENCE)) throw new Error("every user input must have sequence 0xfffffffd");
  checkPairing(btc.partialTxHex, btc.prevouts, btc.harbor);
  tx.outs.forEach((out, i) => {
    if (out.value !== btc.outputs[i]!.value) throw new Error(`partial tx output ${i} doesn't match committed output ${i}`);
  });
}

/**
 * B2/B3: checks every user input's witness is a valid SIGHASH_SINGLE|ANYONECANPAY signature by the
 * key that the prevout script commits to, over this exact transaction.
 */
export function verifyUserSignatures(txHex: string, prevouts: BtcOutput[], userInputs: number): boolean {
  const tx = parseTx(txHex);
  if (prevouts.length < userInputs || tx.ins.length < userInputs || tx.outs.length < userInputs) return false;
  for (let i = 0; i < userInputs; i++) {
    const w = tx.ins[i]!.witness;
    if (w.length !== 2) return false;
    const [sigWithType, pub] = w as [Uint8Array, Uint8Array];
    if (!bytesEqual(p2wpkhScript(pub), fromHex(prevouts[i]!.script))) return false;
    let decoded: { signature: Uint8Array; hashType: number };
    try {
      decoded = bscript.signature.decode(sigWithType);
    } catch {
      return false;
    }
    if (decoded.hashType !== SIGHASH_SINGLE_ACP) return false;
    const hash = tx.hashForWitnessV0(i, p2wpkhScriptCode(pub), prevouts[i]!.value, SIGHASH_SINGLE_ACP);
    if (!ecc.verify(hash, pub, decoded.signature, true)) return false;
  }
  return true;
}

/** §7.4 step 4: vsize ≈ 10.5 + 68·(k+1) + 31·(k+1) for k P2WPKH user pairs plus the keeper pair. */
export function estimateVsize(userInputs: number): number {
  return 10.5 + 68 * (userInputs + 1) + 31 * (userInputs + 1);
}

/**
 * Keeper side (§7.4 steps 1, 4–6). Checks the bundle's outputs against the on-chain commitment
 * (B4) and the user signatures, appends the keeper's fee input k and change output k, signs input k
 * with SIGHASH_ALL, then re-verifies every user signature on the final transaction (B2) and the
 * standardness rules (B5).
 */
export function attachFeeAndFinalize(o: {
  partialTxHex: Hex;
  prevouts: BtcOutput[];
  outputsCommitment: Hex;
  feeUtxo: Utxo;
  feeKey: ECPairInterface;
  changeAddress: string;
  feeRateSatVb: number;
  /**
   * The plan's harbor (bundle.btc.harbor). Every user output must pay exactly this P2WPKH script.
   * When omitted, it is derived from output 0 and still required to be P2WPKH and the same for all.
   */
  harbor?: string;
  /** Upper bound on the absolute fee in sats (default: the fee UTXO minus the change dust limit). */
  maxFeeSats?: bigint;
  /**
   * Indices of the user pairs to include (default: all). Use it when some source UTXOs were
   * already spent: every pair is independently valid, so the rest can still be evacuated.
   * The outputs commitment is always checked over the full set first.
   */
  onlyPairs?: number[];
}): { txHex: Hex; txid: string; feeSats: bigint; vsize: number; feeRate: number; pairs: number[] } {
  const full = parseTx(o.partialTxHex);
  const kAll = o.prevouts.length;
  if (full.version !== 2) throw new Error("partial tx must be version 2");
  if (full.locktime !== 0) throw new Error("partial tx must have locktime 0");
  if (full.ins.length !== kAll || full.outs.length !== kAll) throw new Error("partial tx must have exactly k user pairs");
  if (full.ins.some((i) => i.sequence !== RBF_SEQUENCE)) throw new Error("every user input must have sequence 0xfffffffd");
  assertOutputsCommitment(o.partialTxHex, kAll, o.outputsCommitment);
  const harbor = o.harbor ?? scriptToAddress(full.outs[0]!.script);
  if (!harbor) throw new Error("output 0 doesn't pay a standard address");
  checkPairing(o.partialTxHex, o.prevouts, harbor); // B1
  if (!verifyUserSignatures(o.partialTxHex, o.prevouts, kAll)) throw new Error("user signatures don't verify");
  if (!(o.feeRateSatVb >= 1)) throw new Error("fee rate must be at least 1 sat/vB");
  if (!(o.feeRateSatVb <= MAX_FEE_RATE)) throw new Error(`fee rate ${o.feeRateSatVb} sat/vB is over the ${MAX_FEE_RATE} sat/vB cap`);

  const pairs = o.onlyPairs ?? [...Array(kAll).keys()];
  if (pairs.length === 0) throw new Error("no pairs selected");
  if (new Set(pairs).size !== pairs.length || pairs.some((i) => !Number.isInteger(i) || i < 0 || i >= kAll)) {
    throw new Error("onlyPairs must be distinct indices of user pairs");
  }
  const sub = selectPairs(o.partialTxHex, pairs);
  const tx = parseTx(sub);
  const prevouts = pairs.map((i) => o.prevouts[i]!);
  const k = pairs.length;

  const feeScript = p2wpkhScript(o.feeKey.publicKey);
  if (!bytesEqual(fromHex(o.feeUtxo.script), feeScript)) throw new Error("fee UTXO is not locked to the fee key");
  const changeScript = addressToScript(o.changeAddress);
  const feeSats = BigInt(Math.ceil(o.feeRateSatVb * estimateVsize(k)));
  const change = o.feeUtxo.value - feeSats;
  if (change < dustThreshold(changeScript)) {
    throw new Error(`fee UTXO too small: ${o.feeUtxo.value} sats leaves ${change} after a ${feeSats}-sat fee`);
  }
  if (o.maxFeeSats !== undefined && feeSats > o.maxFeeSats) {
    throw new Error(`fee ${feeSats} sats is over the ${o.maxFeeSats}-sat cap`);
  }
  for (const op of userOutpoints(sub)) {
    if (op.txid === o.feeUtxo.txid && op.vout === o.feeUtxo.vout) throw new Error("fee UTXO is one of the user inputs");
  }

  tx.addInput(txidToHash(o.feeUtxo.txid), o.feeUtxo.vout, RBF_SEQUENCE);
  tx.addOutput(changeScript, change);
  const hash = tx.hashForWitnessV0(k, p2wpkhScriptCode(o.feeKey.publicKey), o.feeUtxo.value, SIGHASH_ALL);
  tx.setWitness(k, [bscript.signature.encode(o.feeKey.sign(hash), SIGHASH_ALL), o.feeKey.publicKey]);

  const txHex = toHex(tx.toBuffer());
  if (!verifyUserSignatures(txHex, prevouts, k)) throw new Error("B2 self-check failed: a user signature broke");
  const allPrevouts = [...prevouts, { script: o.feeUtxo.script, value: o.feeUtxo.value }];
  const std = checkStandardness(txHex, allPrevouts);
  if (!std.ok) throw new Error(`B5 self-check failed: ${std.reasons.join("; ")}`);
  return { txHex, txid: tx.getId(), feeSats, vsize: std.vsize, feeRate: std.feeRate, pairs };
}

/**
 * A partial transaction holding only the selected user pairs, in the given order, witnesses kept.
 * SIGHASH_SINGLE|ANYONECANPAY commits to an input's outpoint, amount and sequence and to the output
 * at the same index, not to the index itself, so moving a whole pair keeps its signature valid.
 */
export function selectPairs(partialTxHex: string, pairs: number[]): Hex {
  const src = parseTx(partialTxHex);
  const tx = new Transaction();
  tx.version = src.version;
  tx.locktime = src.locktime;
  pairs.forEach((i, j) => {
    const input = src.ins[i];
    const output = src.outs[i];
    if (!input || !output) throw new Error(`pair ${i} doesn't exist`);
    tx.addInput(input.hash, input.index, input.sequence);
    tx.addOutput(output.script, output.value);
    tx.setWitness(j, input.witness);
  });
  return toHex(tx.toBuffer());
}

/** B5: version 2, no dust outputs, fee rate ≥ 1 sat/vB, weight under the standard limit. */
export function checkStandardness(
  txHex: string,
  prevouts: BtcOutput[],
): { ok: boolean; reasons: string[]; vsize: number; feeRate: number } {
  const tx = parseTx(txHex);
  const reasons: string[] = [];
  if (tx.version !== 2) reasons.push("version is not 2");
  if (prevouts.length !== tx.ins.length) reasons.push("need one prevout per input");
  tx.outs.forEach((out, i) => {
    if (out.value < dustThreshold(out.script)) reasons.push(`output ${i} is dust (${out.value} sats)`);
  });
  const inSum = prevouts.reduce((s, p) => s + p.value, 0n);
  const outSum = tx.outs.reduce((s, x) => s + x.value, 0n);
  const fee = inSum - outSum;
  const vsize = tx.virtualSize();
  const feeRate = Number(fee) / vsize;
  if (fee < 0n) reasons.push("outputs exceed inputs");
  else if (feeRate < 1) reasons.push(`fee rate ${feeRate.toFixed(2)} sat/vB is below 1`);
  if (tx.weight() >= MAX_STANDARD_WEIGHT) reasons.push(`weight ${tx.weight()} over the standard limit`);
  return { ok: reasons.length === 0, reasons, vsize, feeRate };
}

/**
 * Revocation (spec v1.2, SPEC_CHANGES §2): the only way to invalidate a pre-signed evacuation is
 * to spend its source UTXOs. Spends every given UTXO with SIGHASH_ALL to `to` (a fresh address).
 *
 * To replace a pending evacuation under BIP-125 the revocation needs a higher fee rate and a higher
 * absolute fee than it: use revocationFeeRate() (2× the evacuation rate). The fee is sized from the
 * destination's actual script, is at least 1 sat/vB and MIN_REVOCATION_FEE_SATS, and the result
 * must pass the standardness check.
 */
export function buildRevocation(o: {
  utxos: Utxo[];
  srcKey: ECPairInterface;
  to: string;
  feeRateSatVb: number;
  /** Minimum absolute fee in sats (default MIN_REVOCATION_FEE_SATS). */
  minFeeSats?: bigint;
}): { txHex: Hex; txid: string; feeSats: bigint; value: bigint } {
  if (o.utxos.length === 0) throw new Error("nothing to revoke");
  if (!(o.feeRateSatVb >= 1)) throw new Error("fee rate must be at least 1 sat/vB");
  if (!(o.feeRateSatVb <= MAX_FEE_RATE)) throw new Error(`fee rate ${o.feeRateSatVb} sat/vB is over the ${MAX_FEE_RATE} sat/vB cap`);
  const srcScript = p2wpkhScript(o.srcKey.publicKey);
  const toScript = addressToScript(o.to);
  if (classifyScript(toScript) === "unknown") throw new Error("revoke to a standard address");
  if (bytesEqual(toScript, srcScript)) throw new Error("revoke to a fresh address, not the exposed source");
  const seen = new Set<string>();
  for (const u of o.utxos) {
    if (!bytesEqual(fromHex(u.script), srcScript)) throw new Error(`UTXO ${u.txid}:${u.vout} is not locked to the source key`);
    const k = `${u.txid}:${u.vout}`;
    if (seen.has(k)) throw new Error(`duplicate UTXO ${k}`);
    seen.add(k);
  }
  const total = o.utxos.reduce((s, u) => s + u.value, 0n);
  // P2WPKH input ≈ 68 vB; output = 8 (value) + 1 (script length) + script.
  const vsizeEstimate = 10.5 + 68 * o.utxos.length + 9 + toScript.length;
  const minFee = o.minFeeSats ?? MIN_REVOCATION_FEE_SATS;
  const byRate = BigInt(Math.ceil(o.feeRateSatVb * vsizeEstimate));
  const feeSats = byRate > minFee ? byRate : minFee;
  const value = total - feeSats;
  if (value < dustThreshold(toScript)) throw new Error("UTXOs too small to cover the revocation fee");

  const tx = new Transaction();
  tx.version = 2;
  tx.locktime = 0;
  for (const u of o.utxos) tx.addInput(txidToHash(u.txid), u.vout, RBF_SEQUENCE);
  tx.addOutput(toScript, value);
  const scriptCode = p2wpkhScriptCode(o.srcKey.publicKey);
  o.utxos.forEach((u, i) => {
    const hash = tx.hashForWitnessV0(i, scriptCode, u.value, SIGHASH_ALL);
    tx.setWitness(i, [bscript.signature.encode(o.srcKey.sign(hash), SIGHASH_ALL), o.srcKey.publicKey]);
  });
  const txHex = toHex(tx.toBuffer());
  const std = checkStandardness(txHex, o.utxos.map((u) => ({ script: u.script, value: u.value })));
  if (!std.ok) throw new Error(`revocation is not standard: ${std.reasons.join("; ")}`);
  if (std.feeRate < 1) throw new Error("revocation fee rate is below 1 sat/vB");
  return { txHex, txid: tx.getId(), feeSats, value };
}
