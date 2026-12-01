import { createHash } from "node:crypto";
import { Transaction as ScureTx } from "@scure/btc-signer";
import { Transaction, script as bscript } from "bitcoinjs-lib";
import { ECPair, ecc, fromHex, p2wpkhScript, scriptToAddress, strip0x, toHex, type Utxo } from "../src/index.js";
import type { BtcOutput } from "@casa/core";

export const key = (label: string) =>
  ECPair.fromPrivateKey(createHash("sha256").update(label).digest(), { compressed: true });
export const addrOf = (label: string) => scriptToAddress(p2wpkhScript(key(label).publicKey))!;

export function utxosFor(label: string, values: bigint[]): Utxo[] {
  const script = toHex(p2wpkhScript(key(label).publicKey));
  return values.map((value, i) => ({
    txid: createHash("sha256").update(`${label}-tx-${i}`).digest("hex"),
    vout: i % 3,
    value,
    script,
  }));
}

/**
 * Independent check of a P2WPKH witness signature: the BIP-143 digest is computed by
 * @scure/btc-signer, not bitcoinjs-lib, then verified with secp256k1.
 */
export function scureVerifies(txHex: string, idx: number, prevout: BtcOutput): boolean {
  const raw = Uint8Array.from(Buffer.from(strip0x(txHex), "hex"));
  const tx = ScureTx.fromRaw(raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true });
  const btx = Transaction.fromHex(strip0x(txHex));
  const [sigWithType, pub] = btx.ins[idx]!.witness as [Uint8Array, Uint8Array];
  const { signature, hashType } = bscript.signature.decode(sigWithType);
  const scriptCode = Uint8Array.from([0x76, 0xa9, 0x14, ...fromHex(prevout.script).subarray(2), 0x88, 0xac]);
  const digest = tx.preimageWitnessV0(idx, scriptCode, hashType, prevout.value);
  return ecc.verify(digest, pub, signature, true);
}

export function mutate(txHex: string, f: (tx: Transaction) => void): string {
  const tx = Transaction.fromHex(strip0x(txHex));
  f(tx);
  return tx.toHex();
}
