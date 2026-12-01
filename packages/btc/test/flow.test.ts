// Offline version of the E1 data path: owner presigns, seals and splits; three keepers' shares
// rebuild the key; a keeper opens the bundle, checks the commitment and attaches its fee.
import { describe, expect, it } from "vitest";
import {
  combineShares,
  encodeSharePlaintext,
  decodeSharePlaintext,
  openBundle,
  outputsCommitment,
  planIdOf,
  sealBundle,
  shareCommitment,
  splitKey,
  type BundleV1,
} from "@casa/core";
import { attachFeeAndFinalize, checkPairing, checkStandardness, presign } from "../src/index.js";
import { addrOf, key, utxosFor } from "./helpers.js";

describe("offline E1 data path", () => {
  it("owner → bundle → 3 of 5 shares → keeper broadcast-ready tx", async () => {
    const owner = "0x00000000000000000000000000000000000000c0" as const;
    const planId = planIdOf(owner, `0x${"5a".repeat(32)}`);
    const harbor = addrOf("harbor");
    const utxos = utxosFor("source", [120_000n, 80_000n]);
    const pre = presign({ utxos, srcKey: key("source"), harbor });
    const commitment = outputsCommitment(pre.outputs);

    const bundle: BundleV1 = {
      v: "casa-bundle-v1", planId, qoreChainId: "qorechain-diana",
      btc: { network: "signet", ...pre, harbor, createdAt: 1764280000 },
    };
    const sealed = sealBundle(bundle);
    const shares = await splitKey(sealed.key, 5, 3);
    const commits = shares.map((s, i) => shareCommitment(planId, i, s));
    const plaintexts = shares.map((s, i) => encodeSharePlaintext(planId, i, s));

    // Keepers 1, 3 and 4 post; the shares are checked against the on-chain commitments.
    const posted = [1, 3, 4].map((i) => {
      const d = decodeSharePlaintext(plaintexts[i]!);
      expect(d.planId).toBe(planId);
      expect(shareCommitment(planId, d.idx, d.share)).toBe(commits[i]);
      return d.share;
    });
    const k = await combineShares(posted);
    const opened = openBundle(sealed.ciphertext, k, planId);
    checkPairing(opened.btc.partialTxHex, opened.btc.prevouts, opened.btc.harbor);

    const feeUtxo = utxosFor("keeper-1-fee", [30_000n])[0]!;
    const fin = attachFeeAndFinalize({
      partialTxHex: opened.btc.partialTxHex, prevouts: opened.btc.prevouts, outputsCommitment: commitment,
      feeUtxo, feeKey: key("keeper-1-fee"), changeAddress: addrOf("keeper-1-change"), feeRateSatVb: 4,
    });
    expect(checkStandardness(fin.txHex, [...opened.btc.prevouts, feeUtxo]).ok).toBe(true);
    expect(sealed.ciphertext.length).toBeLessThan(2000); // fits comfortably in PlanSealed event data
  });
});
