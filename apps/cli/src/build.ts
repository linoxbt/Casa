// Owner-side plan construction (spec §5, §7.3): pre-sign → bundle → AES-GCM → Shamir → one QoreSeal
// envelope per keeper → commitments. Pure apart from randomness: no chain access, so it is tested
// offline end to end.
import { randomBytes } from "node:crypto";
import { bytesToHex, type Hex } from "viem";
import {
  Policy,
  QORE_CHAIN_ID,
  outputsCommitment,
  planIdOf,
  sealBundle,
  shareCommitment,
  splitKey,
  type BundleV1,
} from "@casa/core";
import { presign, type ECPairInterface, type Utxo } from "@casa/btc";
import { sealShare } from "@casa/qore";
import type { SealRecipient } from "@qorechain/qoreseal";

export interface KeeperTarget {
  evm: Hex;
  recipient: SealRecipient;
}

export interface BuildPlanInput {
  owner: Hex;
  utxos: Utxo[];
  srcKey: ECPairInterface;
  harbor: string;
  keepers: KeeperTarget[];
  threshold: number;
  policy: Policy;
  triggers: number;
  heartbeatPeriod: bigint;
  rungId: bigint;
  salt?: Hex;
  now?: number;
  chainId?: string;
}

export interface BuiltPlan {
  planId: Hex;
  salt: Hex;
  params: {
    salt: Hex;
    threshold: number;
    policy: number;
    triggers: number;
    heartbeatPeriod: bigint;
    rungId: bigint;
    bundleHash: Hex;
    outputsCommitment: Hex;
    keepers: Hex[];
    shareCommitments: Hex[];
  };
  bundleCiphertext: Hex;
  envelopes: Hex[];
  bundle: BundleV1;
  sizes: { bundleBytes: number; envelopeBytes: number[] };
}

export async function buildPlan(i: BuildPlanInput): Promise<BuiltPlan> {
  const n = i.keepers.length;
  if (i.threshold < 2 || i.threshold > n || n > 9) throw new Error("need 2 ≤ threshold ≤ keepers ≤ 9");
  if (new Set(i.keepers.map((k) => k.evm.toLowerCase())).size !== n) throw new Error("duplicate keeper");
  const chainId = i.chainId ?? QORE_CHAIN_ID;
  const salt = i.salt ?? (`0x${randomBytes(32).toString("hex")}` as Hex);
  const planId = planIdOf(i.owner, salt);

  const pre = presign({ utxos: i.utxos, srcKey: i.srcKey, harbor: i.harbor });
  const bundle: BundleV1 = {
    v: "casa-bundle-v1",
    planId,
    qoreChainId: chainId,
    btc: { network: "signet", ...pre, harbor: i.harbor, createdAt: i.now ?? Math.floor(Date.now() / 1000) },
  };
  const sealed = sealBundle(bundle);
  const shares = await splitKey(sealed.key, n, i.threshold);
  sealed.key.fill(0); // K is never stored: only its shares, each sealed to one keeper

  const envelopes = shares.map((share, idx) => sealShare({ recipient: i.keepers[idx]!.recipient, planId, idx, share, chainId }));
  const shareCommitments = shares.map((share, idx) => shareCommitment(planId, idx, share));
  shares.forEach((s) => s.fill(0));

  return {
    planId,
    salt,
    params: {
      salt,
      threshold: i.threshold,
      policy: i.policy,
      triggers: i.triggers,
      heartbeatPeriod: i.heartbeatPeriod,
      rungId: i.rungId,
      bundleHash: sealed.bundleHash,
      outputsCommitment: outputsCommitment(pre.outputs),
      keepers: i.keepers.map((k) => k.evm),
      shareCommitments,
    },
    bundleCiphertext: bytesToHex(sealed.ciphertext),
    envelopes: envelopes.map((e) => bytesToHex(e)),
    bundle,
    sizes: { bundleBytes: sealed.ciphertext.length, envelopeBytes: envelopes.map((e) => e.length) },
  };
}
