import { split, combine } from "shamir-secret-sharing";
import { bytesToHex } from "viem";
import { KEY_BYTES, SHARE_BYTES, SHARE_PLAINTEXT_BYTES, assertBytes32, type Hex } from "./constants.js";
import { concatBytes, hexToBytesStrict } from "./ids.js";

/** Splits the 32-byte data key into n shares, any t of which rebuild it. Each share is 33 bytes. */
export async function splitKey(key: Uint8Array, n: number, t: number): Promise<Uint8Array[]> {
  if (key.length !== KEY_BYTES) throw new Error("key must be 32 bytes");
  if (!Number.isInteger(n) || !Number.isInteger(t) || t < 2 || t > n || n > 9) {
    throw new Error("need 2 ≤ t ≤ n ≤ 9 (CasaPlans.MAX_KEEPERS)");
  }
  const shares = await split(key, n, t);
  for (const s of shares) if (s.length !== SHARE_BYTES) throw new Error("unexpected share length");
  return shares;
}

/**
 * Rebuilds the key. Shamir can't tell a short set from a full one: fewer than t shares give a
 * wrong key, which AES-GCM then rejects. Callers pass at least the plan's threshold.
 */
export async function combineShares(shares: Uint8Array[]): Promise<Uint8Array> {
  if (shares.length < 2) throw new Error("need at least 2 shares");
  for (const s of shares) if (s.length !== SHARE_BYTES) throw new Error("share must be 33 bytes");
  const key = await combine(shares);
  if (key.length !== KEY_BYTES) throw new Error("combined key has the wrong length");
  return key;
}

/** planId(32) ‖ uint8 idx ‖ share(33) = 66 bytes: the plaintext sealed to keeper idx. */
export function encodeSharePlaintext(planId: Hex, idx: number, share: Uint8Array): Uint8Array {
  assertBytes32(planId, "planId");
  if (!Number.isInteger(idx) || idx < 0 || idx > 255) throw new Error("idx must be a uint8");
  if (share.length !== SHARE_BYTES) throw new Error("share must be 33 bytes");
  return concatBytes([hexToBytesStrict(planId), Uint8Array.of(idx), share]);
}

export function decodeSharePlaintext(pt: Uint8Array): { planId: Hex; idx: number; share: Uint8Array } {
  if (pt.length !== SHARE_PLAINTEXT_BYTES) throw new Error(`share plaintext must be ${SHARE_PLAINTEXT_BYTES} bytes`);
  return { planId: bytesToHex(pt.subarray(0, 32)), idx: pt[32]!, share: pt.slice(33) };
}
