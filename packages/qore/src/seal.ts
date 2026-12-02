// Share envelopes (spec §5.5): one QoreSeal hybrid envelope per keeper, plaintext
// planId ‖ uint8 idx ‖ share (66 bytes), purpose "casa-share-v1".
import { open, seal, envelopeSize, type SealKeyPair, type SealRecipient } from "@qorechain/qoreseal";
import { decodeSharePlaintext, encodeSharePlaintext, shareCommitment, type Hex } from "@casa/core";
import { loadConfig } from "./config.js";

export const SHARE_PURPOSE = "casa-share-v1";

/** Seals one keeper's share. Hybrid mode only: never fall back to mlkem silently (§5.5). */
export function sealShare(o: { recipient: SealRecipient; planId: Hex; idx: number; share: Uint8Array; chainId?: string }): Uint8Array {
  if (!o.recipient.x25519PublicKey) throw new Error("recipient has no X25519 key: hybrid mode needs a verified recipient card");
  return seal({
    chainId: o.chainId ?? loadConfig().chainId,
    purpose: SHARE_PURPOSE,
    recipients: [o.recipient],
    plaintext: encodeSharePlaintext(o.planId, o.idx, o.share),
    mode: "hybrid",
  });
}

export class EnvelopeMismatchError extends Error {}

/**
 * Keeper side: opens its envelope and checks the embedded planId and index match the event, and
 * that the share matches its on-chain commitment (required). Throws on any mismatch (§5.5, §9.3).
 */
export function openShareEnvelope(o: {
  keys: SealKeyPair;
  envelope: Uint8Array;
  planId: Hex;
  idx: number;
  /** The plan's on-chain shareCommitments[idx]. Required: a share is never used unchecked. */
  commitment: Hex;
  chainId?: string;
}): { share: Uint8Array } {
  if (typeof o.commitment !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(o.commitment)) {
    throw new EnvelopeMismatchError("openShareEnvelope needs the on-chain share commitment");
  }
  const pt = open({ chainId: o.chainId ?? loadConfig().chainId, purpose: SHARE_PURPOSE, envelope: o.envelope, keys: o.keys });
  const d = decodeSharePlaintext(pt);
  if (d.planId.toLowerCase() !== o.planId.toLowerCase()) throw new EnvelopeMismatchError("envelope is for another plan");
  if (d.idx !== o.idx) throw new EnvelopeMismatchError(`envelope is for keeper index ${d.idx}, not ${o.idx}`);
  if (shareCommitment(o.planId, o.idx, d.share).toLowerCase() !== o.commitment.toLowerCase()) {
    d.share.fill(0);
    throw new EnvelopeMismatchError("share doesn't match its on-chain commitment");
  }
  return { share: d.share };
}

/** Expected envelope size for one recipient and the 66-byte share plaintext (SPEC_CHANGES §4). */
export const SHARE_ENVELOPE_BYTES = envelopeSize({ mode: "hybrid", recipients: 1, plaintextLength: 66 });
