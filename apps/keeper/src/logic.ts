// Keeper decisions that need no I/O (spec §7.4, §9.3), so they are unit-tested.
import { hexToBytes, type Hex } from "viem";
import { combineShares, openBundle, shareCommitment, type BundleV1 } from "@casa/core";
import { attachFeeAndFinalize, checkBundleHarbor, userOutpoints, type ECPairInterface, type Utxo } from "@casa/btc";

/**
 * §7.4 step 8: the keeper with the lowest index among those that posted shares broadcasts at
 * once; the others wait backoff × rank. Keepers that didn't post rank after every poster.
 */
export function executorDelaySec(self: number, posted: number[], backoffSec = 30): number {
  const posters = [...new Set(posted)].sort((a, b) => a - b);
  const rank = posters.includes(self) ? posters.indexOf(self) : posters.length + self;
  return rank * backoffSec;
}

/** Shares from SharePosted events, checked against the on-chain commitments (never trusted blindly). */
export function checkedShares(planId: Hex, posted: Map<number, Hex>, commitments: Hex[]): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const [idx, share] of [...posted.entries()].sort((a, b) => a[0] - b[0])) {
    if (shareCommitment(planId, idx, hexToBytes(share)).toLowerCase() !== commitments[idx]?.toLowerCase()) {
      throw new Error(`posted share ${idx} doesn't match its commitment`);
    }
    out.push(hexToBytes(share));
  }
  return out;
}

/** Rebuilds K from ≥ threshold posted shares and decrypts the bundle (§9.3 on PlanReleased). */
export async function rebuildBundle(o: {
  planId: Hex;
  bundleCiphertext: Hex;
  posted: Map<number, Hex>;
  commitments: Hex[];
  threshold: number;
  qoreChainId?: string;
}): Promise<BundleV1> {
  const shares = checkedShares(o.planId, o.posted, o.commitments);
  if (shares.length < o.threshold) throw new Error(`only ${shares.length} of ${o.threshold} shares posted`);
  const key = await combineShares(shares.slice(0, o.threshold));
  let bundle: BundleV1;
  try {
    bundle = openBundle(hexToBytes(o.bundleCiphertext), key, o.planId, o.qoreChainId);
  } finally {
    key.fill(0);
  }
  checkBundleHarbor(bundle.btc); // §7.2: P2WPKH harbor, every output pays it, pairing intact
  return bundle;
}

/**
 * §7.4 steps 1, 2, 4–6: given which user outpoints are still unspent, finalize the remaining
 * pairs with the keeper's fee input. Returns null when everything already moved.
 */
export function finalizeEvacuation(o: {
  bundle: BundleV1;
  outputsCommitment: Hex;
  unspent: boolean[];
  feeUtxo: Utxo;
  feeKey: ECPairInterface;
  changeAddress: string;
  feeRateSatVb: number;
  /** The plan's harbor (defaults to bundle.btc.harbor): every user output must pay it. */
  harbor?: string;
}): ReturnType<typeof attachFeeAndFinalize> | null {
  const k = o.bundle.btc.prevouts.length;
  if (o.unspent.length !== k) throw new Error("need one unspent flag per user input");
  const pairs = o.unspent.flatMap((u, i) => (u ? [i] : []));
  if (pairs.length === 0) return null;
  return attachFeeAndFinalize({
    partialTxHex: o.bundle.btc.partialTxHex,
    prevouts: o.bundle.btc.prevouts,
    outputsCommitment: o.outputsCommitment,
    feeUtxo: o.feeUtxo,
    feeKey: o.feeKey,
    changeAddress: o.changeAddress,
    feeRateSatVb: o.feeRateSatVb,
    harbor: o.harbor ?? o.bundle.btc.harbor,
    onlyPairs: pairs,
  });
}

export function bundleOutpoints(bundle: BundleV1) {
  return userOutpoints(bundle.btc.partialTxHex);
}
