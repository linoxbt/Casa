// Offline E1: the owner builds a plan for 5 keepers; each keeper opens and checks its envelope;
// three post their shares; any keeper rebuilds the bundle and finalizes the evacuation.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bytesToHex, type Hex } from "viem";
import { Policy, TRIGGER } from "@casa/core";
import { ECPair, checkStandardness, p2wpkhScript, scriptToAddress, toHex, type Utxo } from "@casa/btc";
import { createIdentity, openShareEnvelope, type Identity } from "@casa/qore";
import { buildPlan } from "../../cli/src/build.js";
import { executorDelaySec, finalizeEvacuation, rebuildBundle } from "../src/logic.js";

const key = (l: string) => ECPair.fromPrivateKey(createHash("sha256").update(l).digest());
const addr = (l: string) => scriptToAddress(p2wpkhScript(key(l).publicKey))!;
const utxo = (l: string, i: number, value: bigint): Utxo => ({
  txid: createHash("sha256").update(`${l}${i}`).digest("hex"), vout: 0, value, script: toHex(p2wpkhScript(key(l).publicKey)),
});

describe("executor order (§7.4 step 8)", () => {
  it("lowest poster goes first, others back off by rank", () => {
    expect(executorDelaySec(1, [4, 1, 3])).toBe(0);
    expect(executorDelaySec(3, [4, 1, 3])).toBe(30);
    expect(executorDelaySec(4, [4, 1, 3])).toBe(60);
    expect(executorDelaySec(0, [4, 1, 3])).toBe(90); // didn't post
  });
});

describe("offline E1 flow", () => {
  it("owner builds, keepers open, 3 shares rebuild, a keeper finalizes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "casa-k-"));
    const keepers: Identity[] = [];
    for (let i = 1; i <= 5; i++) keepers.push(await createIdentity("keeper", `k${i}`, dir));
    const owner = "0x00000000000000000000000000000000000000c0" as Hex;
    const plan = await buildPlan({
      owner,
      utxos: [utxo("src", 0, 120_000n), utxo("src", 1, 30_000n)],
      srcKey: key("src"),
      harbor: addr("harbor"),
      keepers: keepers.map((k) => ({ evm: k.evm, recipient: { mlkemPublicKey: k.seal!.mlkemPublicKey, x25519PublicKey: k.seal!.x25519PublicKey } })),
      threshold: 3,
      policy: Policy.MONITOR,
      triggers: TRIGGER.PANIC,
      heartbeatPeriod: 0n,
      rungId: 0n,
    });
    expect(plan.sizes.envelopeBytes).toEqual([1786, 1786, 1786, 1786, 1786]);
    expect(plan.params.keepers).toEqual(keepers.map((k) => k.evm));

    // Each keeper acks its envelope against the commitment; nobody can open another's.
    const opened = keepers.map((k, idx) =>
      openShareEnvelope({
        keys: k.seal!, envelope: Buffer.from(plan.envelopes[idx]!.slice(2), "hex"), planId: plan.planId, idx,
        commitment: plan.params.shareCommitments[idx], chainId: "qorechain-diana",
      }).share,
    );
    expect(() => openShareEnvelope({
      keys: keepers[0]!.seal!, envelope: Buffer.from(plan.envelopes[1]!.slice(2), "hex"), planId: plan.planId, idx: 1,
      commitment: plan.params.shareCommitments[1]!, chainId: "qorechain-diana",
    })).toThrow();

    // Keepers 4, 1 and 2 post (out of order); two shares aren't enough.
    const posted = new Map<number, Hex>([[4, bytesToHex(opened[4]!)], [1, bytesToHex(opened[1]!)]]);
    const base = { planId: plan.planId, bundleCiphertext: plan.bundleCiphertext, commitments: plan.params.shareCommitments, threshold: 3 };
    await expect(rebuildBundle({ ...base, posted })).rejects.toThrow(/only 2 of 3/);
    posted.set(2, bytesToHex(opened[2]!));
    const bundle = await rebuildBundle({ ...base, posted });
    expect(bundle.btc.harbor).toBe(addr("harbor"));

    // A forged share is refused before combining.
    const forged = new Map(posted);
    forged.set(0, bytesToHex(new Uint8Array(33).fill(1)));
    await expect(rebuildBundle({ ...base, posted: forged })).rejects.toThrow(/commitment/);

    const feeUtxo = utxo("k1-fee", 0, 30_000n);
    const fin = finalizeEvacuation({
      bundle, outputsCommitment: plan.params.outputsCommitment, unspent: [true, true],
      feeUtxo, feeKey: key("k1-fee"), changeAddress: addr("k1-fee"), feeRateSatVb: 4,
    })!;
    expect(checkStandardness(fin.txHex, [...bundle.btc.prevouts, feeUtxo]).ok).toBe(true);

    // One source UTXO already moved: only the other pair is evacuated.
    const partial = finalizeEvacuation({
      bundle, outputsCommitment: plan.params.outputsCommitment, unspent: [false, true],
      feeUtxo, feeKey: key("k1-fee"), changeAddress: addr("k1-fee"), feeRateSatVb: 4,
    })!;
    expect(partial.pairs).toEqual([1]);
    expect(finalizeEvacuation({
      bundle, outputsCommitment: plan.params.outputsCommitment, unspent: [false, false],
      feeUtxo, feeKey: key("k1-fee"), changeAddress: addr("k1-fee"), feeRateSatVb: 4,
    })).toBeNull();
  });
});
