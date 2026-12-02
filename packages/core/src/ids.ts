import { encodeAbiParameters, encodePacked, keccak256, pad, stringToHex, toHex, bytesToHex, isAddress } from "viem";
import { sha256 } from "@noble/hashes/sha2.js";
import { TAG, assertBytes32, type Hex } from "./constants.js";
import type { BtcOutput } from "./types.js";

export type OwnerAction = "PANIC" | "APPROVE" | "CANCEL" | "HEARTBEAT" | "CLAIM";
export const OWNER_ACTIONS: readonly OwnerAction[] = ["PANIC", "APPROVE", "CANCEL", "HEARTBEAT", "CLAIM"];

/**
 * The exact bytes an owner (or a Coalmine solver) signs with ML-DSA-87.
 * Solidity: abi.encodePacked("CASA:v1:", action, block.chainid, verifier, id, nonce)
 * where action is `bytes`, chainid and nonce are uint256, verifier an address and id a bytes32.
 * For CLAIM: verifier = the CoalmineRung, id = bytes32(rungId), nonce = the solution d.
 */
export function ownerMessage(p: { action: OwnerAction; chainId: bigint; verifier: Hex; id: Hex; nonce: bigint }): Hex {
  if (!OWNER_ACTIONS.includes(p.action)) throw new Error(`unknown action ${p.action}`);
  if (!isAddress(p.verifier, { strict: false })) throw new Error("verifier must be an address");
  assertBytes32(p.id, "id");
  return encodePacked(
    ["string", "bytes", "uint256", "address", "bytes32", "uint256"],
    [TAG.OWNER, stringToHex(p.action), p.chainId, p.verifier, p.id, p.nonce],
  );
}

/** bytes32(rungId), the `id` of a CLAIM message. */
export function rungIdToBytes32(rungId: bigint): Hex {
  return pad(toHex(rungId), { size: 32 });
}

/** keccak256(abi.encode("CASA:v1:PLAN", owner, salt)) */
export function planIdOf(owner: Hex, salt: Hex): Hex {
  if (!isAddress(owner, { strict: false })) throw new Error("owner must be an address");
  assertBytes32(salt, "salt");
  return keccak256(
    encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "bytes32" }], [TAG.PLAN, owner, salt]),
  );
}

/** keccak256(abi.encodePacked("CASA:v1:SHARE", planId, uint8 idx, share)) */
export function shareCommitment(planId: Hex, idx: number, share: Uint8Array): Hex {
  assertBytes32(planId, "planId");
  if (!Number.isInteger(idx) || idx < 0 || idx > 255) throw new Error("idx must be a uint8");
  return keccak256(encodePacked(["string", "bytes32", "uint8", "bytes"], [TAG.SHARE, planId, idx, bytesToHex(share)]));
}

const U64_MAX = (1n << 64n) - 1n;

/** sha256("CASA:v1:OUTPUTS" ‖ u8 count ‖ for each output: u16be len(script) ‖ script ‖ u64be value) */
export function outputsCommitment(outputs: BtcOutput[]): Hex {
  if (outputs.length > 255) throw new Error("at most 255 outputs");
  const parts: Uint8Array[] = [new TextEncoder().encode(TAG.OUTPUTS), Uint8Array.of(outputs.length)];
  for (const o of outputs) {
    const script = hexToBytesStrict(o.script);
    if (script.length > 0xffff) throw new Error("script too long");
    if (o.value < 0n || o.value > U64_MAX) throw new Error("value out of range");
    const len = new Uint8Array(2);
    new DataView(len.buffer).setUint16(0, script.length, false);
    const val = new Uint8Array(8);
    new DataView(val.buffer).setBigUint64(0, o.value, false);
    parts.push(len, script, val);
  }
  return bytesToHex(sha256(concatBytes(parts)));
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function hexToBytesStrict(h: string): Uint8Array {
  // Never echo the input: callers pass secrets (keys, shares) through here.
  if (typeof h !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(h)) {
    throw new Error(`not 0x-prefixed even-length hex (length ${typeof h === "string" ? h.length : "n/a"})`);
  }
  const out = new Uint8Array((h.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 + 2 * i, 4 + 2 * i), 16);
  return out;
}
