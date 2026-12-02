// ML-DSA-87 key registration and owner-message signing (spec §4, §5.6).
import {
  buildRegisterPqcKeyMsg,
  fetchPqcStatus,
  pqcSign,
  pqcStatusPublicKey,
  pqcVerify,
  signProofOfPossession,
} from "@qorechain/sdk";
import { TAG, hexToBytesStrict, ownerMessage, type Hex, type OwnerAction } from "@casa/core";
import { loadConfig, type QoreConfig } from "./config.js";
import type { Identity } from "./identity.js";
import { sendNative, type NativeTxResult } from "./tx.js";
import { timedFetch } from "./util.js";

export const ML_DSA_87_SIGNATURE_BYTES = 4627;

const bytesEq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const toHex = (b: Uint8Array): Hex => `0x${Buffer.from(b).toString("hex")}`;

export interface PqcRegistration {
  registered: boolean;
  /** The registered key equals this identity's key and was registered with a proof of possession. */
  matches: boolean;
  /** Whether the chain says the registered key was proven by a proof of possession. */
  possessionProven?: boolean;
}

export async function pqcRegistration(id: Identity, cfg: QoreConfig = loadConfig()): Promise<PqcRegistration> {
  const status = await fetchPqcStatus({ rest: cfg.rest, address: id.cosmos, fetch: timedFetch() });
  if (!status.registered) return { registered: false, matches: false };
  const pk = pqcStatusPublicKey(status);
  const possessionProven = status.possessionProven === true;
  // A key registered without a proof of possession may be one whose secret this account doesn't
  // hold: never report it as ours.
  return { registered: true, matches: possessionProven && !!pk && bytesEq(pk, id.account.pqc.publicKey), possessionProven };
}

/**
 * Registers the identity's ML-DSA-87 key with a proof of possession (classical-only tx, the only
 * one the chain accepts without a PQC signature). Idempotent. Refuses when a different key is
 * registered: rotating would close the account's EVM window (§3.6).
 */
export async function ensurePqcRegistered(id: Identity, cfg: QoreConfig = loadConfig()): Promise<NativeTxResult | null> {
  const reg = await pqcRegistration(id, cfg);
  if (reg.registered) {
    if (!reg.possessionProven) throw new Error(`${id.cosmos} has an ML-DSA-87 key registered without a proof of possession; refusing to continue`);
    if (!reg.matches) throw new Error(`${id.cosmos} has a different ML-DSA-87 key registered; refusing to continue`);
    return null;
  }
  const proofOfPossession = signProofOfPossession({ chainId: cfg.chainId, account: id.cosmos, keypair: id.account.pqc });
  const msg = buildRegisterPqcKeyMsg(id.cosmos, { pqcKeypair: id.account.pqc, proofOfPossession });
  return sendNative(id, [msg], { mode: "classical", cfg });
}

const OWNER_PREFIX = new TextEncoder().encode(TAG.OWNER); // "CASA:v1:"

/**
 * ML-DSA-87 signature over the exact message bytes (e.g. CasaPlans.ownerMessageFor). Refuses any
 * message that doesn't start with the ASCII domain prefix "CASA:v1:", so the owner key can't be
 * used as a signing oracle for anything else. Prefer pqSignOwnerMessage, which builds the bytes.
 */
export function pqSign(id: Identity, message: Hex): Hex {
  const bytes = hexToBytesStrict(message);
  if (bytes.length <= OWNER_PREFIX.length || !OWNER_PREFIX.every((b, i) => bytes[i] === b)) {
    throw new Error('pqSign only signs Casa owner messages (prefix "CASA:v1:")');
  }
  const sig = pqcSign(id.account.pqc.secretKey, bytes);
  if (sig.length !== ML_DSA_87_SIGNATURE_BYTES) throw new Error(`unexpected signature length ${sig.length}`);
  if (!pqcVerify(id.account.pqc.publicKey, bytes, sig)) throw new Error("signature self-check failed");
  return toHex(sig);
}

/**
 * Builds abi.encodePacked("CASA:v1:", action, chainid, verifier, id, nonce) with @casa/core's
 * ownerMessage and signs it with ML-DSA-87. Returns the message too, so callers can compare it to
 * CasaPlans.ownerMessageFor before sending.
 */
export function pqSignOwnerMessage(
  id: Identity,
  fields: { action: OwnerAction; chainId: bigint; verifier: Hex; id: Hex; nonce: bigint },
): { message: Hex; signature: Hex } {
  const message = ownerMessage(fields);
  return { message, signature: pqSign(id, message) };
}

/** Registration status for any address (no keys needed): used by the read-only preview. */
export async function pqcStatusOf(cosmos: string, cfg: QoreConfig = loadConfig()): Promise<{ registered: boolean; possessionProven?: boolean }> {
  const s = (await fetchPqcStatus({ rest: cfg.rest, address: cosmos, fetch: timedFetch() })) as { registered: boolean; possessionProven?: boolean };
  return { registered: !!s.registered, possessionProven: s.possessionProven };
}
