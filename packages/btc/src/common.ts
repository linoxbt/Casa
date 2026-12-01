import * as ecc from "tiny-secp256k1";
import { ECPairFactory, type ECPairInterface } from "ecpair";
import { initEccLib, networks, payments, address as baddress } from "bitcoinjs-lib";
import { hexToBytesStrict, type Hex } from "@casa/core";

initEccLib(ecc);
export const ECPair = ECPairFactory(ecc);
export type { ECPairInterface };
export { ecc };

/** Signet uses the testnet address format (tb1…). */
export const NETWORK = networks.testnet;

/** SIGHASH_SINGLE | SIGHASH_ANYONECANPAY. */
export const SIGHASH_SINGLE_ACP = 0x83;
export const SIGHASH_ALL = 0x01;
/** nSequence that signals BIP-125 replace-by-fee. */
export const RBF_SEQUENCE = 0xfffffffd;
/** Dust limit for P2WPKH outputs at the default 3 sat/vB dust relay fee. */
export const DUST_P2WPKH = 294n;
/** Standard transaction weight limit (MAX_STANDARD_TX_WEIGHT). */
export const MAX_STANDARD_WEIGHT = 400_000;
/** Keeps the pre-signed transaction and the bundle comfortably small. */
export const MAX_USER_INPUTS = 100;

export interface Utxo {
  txid: string;
  vout: number;
  value: bigint;
  script: Hex;
}

export function toHex(b: Uint8Array): Hex {
  let s = "0x";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s as Hex;
}

export const fromHex = (h: string): Uint8Array => hexToBytesStrict(h.startsWith("0x") ? h : `0x${h}`);
export const strip0x = (h: string): string => (h.startsWith("0x") ? h.slice(2) : h);

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function p2wpkhScript(pubkey: Uint8Array): Uint8Array {
  return payments.p2wpkh({ pubkey, network: NETWORK }).output!;
}

/** BIP-143 scriptCode for a P2WPKH spend: the P2PKH script of the same key. */
export function p2wpkhScriptCode(pubkey: Uint8Array): Uint8Array {
  return payments.p2pkh({ pubkey, network: NETWORK }).output!;
}

export function addressToScript(addr: string): Uint8Array {
  return baddress.toOutputScript(addr, NETWORK);
}

export function scriptToAddress(script: Uint8Array): string | null {
  try {
    return baddress.fromOutputScript(script, NETWORK);
  } catch {
    return null;
  }
}

export type ScriptType = "p2pk" | "p2pkh" | "p2wpkh" | "p2tr" | "p2sh" | "p2wsh" | "unknown";

export function classifyScript(s: Uint8Array): ScriptType {
  if (s.length === 22 && s[0] === 0x00 && s[1] === 0x14) return "p2wpkh";
  if (s.length === 34 && s[0] === 0x00 && s[1] === 0x20) return "p2wsh";
  if (s.length === 34 && s[0] === 0x51 && s[1] === 0x20) return "p2tr";
  if (s.length === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 0x14 && s[23] === 0x88 && s[24] === 0xac) return "p2pkh";
  if (s.length === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87) return "p2sh";
  if ((s.length === 35 && s[0] === 0x21 && s[34] === 0xac) || (s.length === 67 && s[0] === 0x41 && s[66] === 0xac)) return "p2pk";
  return "unknown";
}

/** Dust threshold per output type at 3 sat/vB (Bitcoin Core GetDustThreshold). */
export function dustThreshold(s: Uint8Array): bigint {
  switch (classifyScript(s)) {
    case "p2wpkh":
      return 294n;
    case "p2wsh":
    case "p2tr":
      return 330n;
    case "p2sh":
      return 540n;
    default:
      return 546n;
  }
}
