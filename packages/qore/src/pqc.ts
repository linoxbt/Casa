// ML-DSA-87 key registration and owner-message signing (spec §4, §5.6).
import {
  buildRegisterPqcKeyMsg,
  fetchPqcStatus,
  pqcSign,
  pqcStatusPublicKey,
  pqcVerify,
  signProofOfPossession,
} from "@qorechain/sdk";
import { hexToBytesStrict, type Hex } from "@casa/core";
import { loadConfig, type QoreConfig } from "./config.js";
import type { Identity } from "./identity.js";
import { sendNative, type NativeTxResult } from "./tx.js";

export const ML_DSA_87_SIGNATURE_BYTES = 4627;

const bytesEq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const toHex = (b: Uint8Array): Hex => `0x${Buffer.from(b).toString("hex")}`;

export interface PqcRegistration {
  registered: boolean;
  /** The registered key equals this identity's key. */
  matches: boolean;
}

export async function pqcRegistration(id: Identity, cfg: QoreConfig = loadConfig()): Promise<PqcRegistration> {
  const status = await fetchPqcStatus({ rest: cfg.rest, address: id.cosmos });
  if (!status.registered) return { registered: false, matches: false };
  const pk = pqcStatusPublicKey(status);
  return { registered: true, matches: !!pk && bytesEq(pk, id.account.pqc.publicKey) };
}

/**
 * Registers the identity's ML-DSA-87 key with a proof of possession (classical-only tx, the only
 * one the chain accepts without a PQC signature). Idempotent. Refuses when a different key is
 * registered: rotating would close the account's EVM window (§3.6).
 */
export async function ensurePqcRegistered(id: Identity, cfg: QoreConfig = loadConfig()): Promise<NativeTxResult | null> {
  const reg = await pqcRegistration(id, cfg);
  if (reg.registered) {
    if (!reg.matches) throw new Error(`${id.cosmos} has a different ML-DSA-87 key registered; refusing to continue`);
    return null;
  }
  const proofOfPossession = signProofOfPossession({ chainId: cfg.chainId, account: id.cosmos, keypair: id.account.pqc });
  const msg = buildRegisterPqcKeyMsg(id.cosmos, { pqcKeypair: id.account.pqc, proofOfPossession });
  return sendNative(id, [msg], { mode: "classical", cfg });
}

/** ML-DSA-87 signature over the exact message bytes (e.g. CasaPlans.ownerMessageFor). */
export function pqSign(id: Identity, message: Hex): Hex {
  const sig = pqcSign(id.account.pqc.secretKey, hexToBytesStrict(message));
  if (sig.length !== ML_DSA_87_SIGNATURE_BYTES) throw new Error(`unexpected signature length ${sig.length}`);
  if (!pqcVerify(id.account.pqc.publicKey, hexToBytesStrict(message), sig)) throw new Error("signature self-check failed");
  return toHex(sig);
}

/** Registration status for any address (no keys needed): used by the read-only preview. */
export async function pqcStatusOf(cosmos: string, cfg: QoreConfig = loadConfig()): Promise<{ registered: boolean; possessionProven?: boolean }> {
  const s = (await fetchPqcStatus({ rest: cfg.rest, address: cosmos })) as { registered: boolean; possessionProven?: boolean };
  return { registered: !!s.registered, possessionProven: s.possessionProven };
}
