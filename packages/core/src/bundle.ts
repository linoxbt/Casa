import { gcm } from "@noble/ciphers/aes.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { keccak256, bytesToHex } from "viem";
import {
  GCM_NONCE_BYTES,
  KEY_BYTES,
  QORE_CHAIN_ID,
  TAG,
  assertBytes32,
  isHex,
  type Hex,
} from "./constants.js";
import { concatBytes } from "./ids.js";
import type { BtcOutput, BundleV1 } from "./types.js";

// ---------------- canonical JSON ----------------

/**
 * Canonical JSON: object keys sorted (UTF-16 code unit order, as Array.prototype.sort), no
 * whitespace, UTF-8. Numbers must be safe integers; bigints are written as JSON integers.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "string":
      return JSON.stringify(value);
    case "bigint":
      if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error("bigint outside the safe JSON integer range");
      }
      return value.toString();
    case "number":
      if (!Number.isSafeInteger(value)) throw new Error("only safe integers are allowed in canonical JSON");
      return String(value);
    case "object": {
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
      const keys = Object.keys(value as object)
        .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
    }
    default:
      throw new Error(`cannot encode ${typeof value}`);
  }
}

// ---------------- encode / decode ----------------

export function encodeBundle(b: BundleV1): Uint8Array {
  validateBundle(b);
  return new TextEncoder().encode(canonicalJson(b));
}

/** Parses and validates a bundle. Rejects anything that isn't exactly casa-bundle-v1 canonical JSON. */
export function decodeBundle(bytes: Uint8Array): BundleV1 {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const raw = JSON.parse(text) as Record<string, any>;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("bundle must be an object");
  const btc = raw.btc ?? {};
  const toOutputs = (xs: unknown, what: string): BtcOutput[] => {
    if (!Array.isArray(xs)) throw new Error(`${what} must be an array`);
    return xs.map((o: any) => {
      if (!o || !Number.isSafeInteger(o.value) || o.value < 0) throw new Error(`${what}: bad value`);
      return { script: o.script, value: BigInt(o.value) };
    });
  };
  const b: BundleV1 = {
    v: raw.v,
    planId: raw.planId,
    qoreChainId: raw.qoreChainId,
    btc: {
      network: btc.network,
      partialTxHex: btc.partialTxHex,
      prevouts: toOutputs(btc.prevouts, "prevouts"),
      outputs: toOutputs(btc.outputs, "outputs"),
      harbor: btc.harbor,
      createdAt: btc.createdAt,
    },
  };
  validateBundle(b);
  if (canonicalJson(b) !== text) throw new Error("bundle is not canonical JSON (unknown fields or ordering)");
  return b;
}

export function validateBundle(b: BundleV1): void {
  if (b.v !== TAG.BUNDLE_VERSION) throw new Error(`unsupported bundle version ${String(b.v)}`);
  assertBytes32(b.planId, "planId");
  if (typeof b.qoreChainId !== "string" || b.qoreChainId.length === 0) throw new Error("qoreChainId missing");
  const btc = b.btc;
  if (!btc || btc.network !== "signet") throw new Error("btc.network must be signet");
  if (!isHex(btc.partialTxHex) || btc.partialTxHex.length < 4) throw new Error("btc.partialTxHex must be hex");
  if (btc.outputs.length === 0) throw new Error("btc.outputs is empty");
  if (btc.prevouts.length !== btc.outputs.length) throw new Error("one prevout per user input/output pair");
  for (const o of [...btc.prevouts, ...btc.outputs]) {
    if (!isHex(o.script) || o.script.length < 4) throw new Error("output script must be hex");
    if (typeof o.value !== "bigint" || o.value < 0n) throw new Error("output value must be a non-negative bigint");
  }
  if (typeof btc.harbor !== "string" || btc.harbor.length === 0) throw new Error("btc.harbor missing");
  // Harbor rule (§7.2): one P2WPKH (tb1q…) harbor, and every user output pays exactly its script.
  // The full address ⇄ script equality is checked by @casa/btc (checkBundleHarbor), which has bech32.
  if (!/^tb1q[02-9ac-hj-np-z]{38}$/.test(btc.harbor)) throw new Error("btc.harbor must be a lowercase P2WPKH signet address (tb1q…)");
  const harborScript = btc.outputs[0]!.script.toLowerCase();
  if (!/^0x0014[0-9a-f]{40}$/.test(harborScript)) throw new Error("btc.outputs must pay a P2WPKH script");
  if (btc.outputs.some((o) => o.script.toLowerCase() !== harborScript)) throw new Error("every btc.output must pay the one harbor");
  if (!Number.isSafeInteger(btc.createdAt) || btc.createdAt <= 0) throw new Error("btc.createdAt must be unix seconds");
}

// ---------------- encryption ----------------

/** utf8("CASA:v1:BUNDLE|" + qoreChainId + "|" + planId), planId in lowercase 0x hex. */
export function bundleAad(planId: Hex, qoreChainId: string = QORE_CHAIN_ID): Uint8Array {
  assertBytes32(planId, "planId");
  return new TextEncoder().encode(`${TAG.BUNDLE}|${qoreChainId}|${planId.toLowerCase()}`);
}

/**
 * Encrypts a bundle under a fresh random 32-byte key.
 * ciphertext = nonce(12) ‖ AES-256-GCM(key, nonce, bundle, aad) (tag included); bundleHash = keccak256(ciphertext).
 * `opts` exists for deterministic tests only; production callers must not pass it.
 */
export function sealBundle(
  b: BundleV1,
  opts?: { key?: Uint8Array; nonce?: Uint8Array },
): { key: Uint8Array; ciphertext: Uint8Array; bundleHash: Hex } {
  const key = opts?.key ?? randomBytes(KEY_BYTES);
  const nonce = opts?.nonce ?? randomBytes(GCM_NONCE_BYTES);
  if (key.length !== KEY_BYTES) throw new Error("key must be 32 bytes");
  if (nonce.length !== GCM_NONCE_BYTES) throw new Error("nonce must be 12 bytes");
  const sealed = gcm(key, nonce, bundleAad(b.planId, b.qoreChainId)).encrypt(encodeBundle(b));
  const ciphertext = concatBytes([nonce, sealed]);
  return { key, ciphertext, bundleHash: keccak256(bytesToHex(ciphertext)) };
}

/** Decrypts and validates a bundle, and checks it belongs to `planId` on `qoreChainId`. */
export function openBundle(
  ciphertext: Uint8Array,
  key: Uint8Array,
  planId: Hex,
  qoreChainId: string = QORE_CHAIN_ID,
): BundleV1 {
  if (key.length !== KEY_BYTES) throw new Error("key must be 32 bytes");
  if (ciphertext.length < GCM_NONCE_BYTES + 16) throw new Error("ciphertext too short");
  const nonce = ciphertext.subarray(0, GCM_NONCE_BYTES);
  const pt = gcm(key, nonce, bundleAad(planId, qoreChainId)).decrypt(ciphertext.subarray(GCM_NONCE_BYTES));
  const b = decodeBundle(pt);
  if (b.planId.toLowerCase() !== planId.toLowerCase()) throw new Error("bundle planId mismatch");
  if (b.qoreChainId !== qoreChainId) throw new Error("bundle chain mismatch");
  return b;
}

export function bundleHashOf(ciphertext: Uint8Array): Hex {
  return keccak256(bytesToHex(ciphertext));
}
