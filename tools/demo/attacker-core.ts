// The demo attacker's decision (spec §15): it holds a copy of the exposed source key, as a quantum
// attacker would after deriving it, and tries to sweep whatever is left. Pure, so it is tested.
import { buildRevocation, type ECPairInterface, type Utxo } from "@casa/btc";

export type SweepAttempt =
  | { result: "address empty"; utxos: 0 }
  | { result: "sweep built"; utxos: number; sats: bigint; txHex: `0x${string}`; txid: string };

export function sweepAttempt(o: { utxos: Utxo[]; key: ECPairInterface; to: string; feeRateSatVb: number }): SweepAttempt {
  if (o.utxos.length === 0) return { result: "address empty", utxos: 0 };
  // A sweep is the same transaction shape as an owner revocation: every UTXO, SIGHASH_ALL, one output.
  const tx = buildRevocation({ utxos: o.utxos, srcKey: o.key, to: o.to, feeRateSatVb: o.feeRateSatVb });
  return { result: "sweep built", utxos: o.utxos.length, sats: tx.value, txHex: tx.txHex, txid: tx.txid };
}

export function demoEvent(type: "AttackerCountdown" | "AttackerSweep", data: Record<string, unknown>) {
  return { id: `demo:${type}:${Date.now()}`, ts: Math.floor(Date.now() / 1000), source: "demo", type, status: "informational", data, demo: true };
}
