// Helpers for the QoreChain-side end-to-end tests (E3, E4). Their plans use SYNTHETIC Bitcoin
// inputs: the contracts never read Bitcoin, so these tests exercise the real contracts, the real
// ML-DSA-87 precompiles and real keepers' envelopes without signet funds. Nothing from such a plan
// can ever be broadcast. E1 and E2 use real signet UTXOs.
import { createHash } from "node:crypto";
import { hexToBytes, type Hex } from "viem";
import { Policy, TRIGGER, casaKeepersAbi, casaPlansAbi } from "@casa/core";
import { ECPair, p2wpkhScript, scriptToAddress, toHex, type Utxo } from "@casa/btc";
import {
  ensurePqcRegistered,
  evmOf,
  explorerTx,
  getPlan,
  loadDeploymentsFile,
  openShareEnvelope,
  ownerWindow,
  planSealed,
  publicClient,
  readCard,
  sendEvm,
  verifyKeeperCard,
  type Identity,
} from "@casa/qore";
import { buildPlan } from "../../apps/cli/src/build.js";

export const d = loadDeploymentsFile();

/** Owner window that may also reach CasaKeepers (to withdraw slashing proceeds). */
export const ownerPlusKeepersWindow = (value = 0n) => ({ ...ownerWindow(d, value), targets: [d.casaPlans, d.casaKeepers] });

export async function createSyntheticPlan(owner: Identity, o: { tag: string; keeperNames: string[]; fee: bigint }) {
  await ensurePqcRegistered(owner);
  const srcKey = ECPair.fromPrivateKey(createHash("sha256").update(`casa-synthetic-source-${o.tag}`).digest());
  const harbor = scriptToAddress(p2wpkhScript(ECPair.fromPrivateKey(createHash("sha256").update(`casa-synthetic-harbor-${o.tag}`).digest()).publicKey))!;
  const utxos: Utxo[] = [0, 1].map((i) => ({
    txid: createHash("sha256").update(`casa-synthetic-utxo-${o.tag}-${i}`).digest("hex"),
    vout: 0,
    value: 50_000n,
    script: toHex(p2wpkhScript(srcKey.publicKey)),
  }));
  const pub = publicClient();
  const keepers = [];
  for (const name of o.keeperNames) {
    const card = readCard(name);
    const evm = evmOf(card.address);
    const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [evm] });
    const { recipient } = await verifyKeeperCard(card, { address: card.address, expectedKemKeyHash: info.kemKeyHash });
    keepers.push({ evm, recipient });
  }
  const plan = await buildPlan({
    owner: owner.evm, utxos, srcKey, harbor, keepers, threshold: 3, policy: Policy.MONITOR, triggers: TRIGGER.PANIC, heartbeatPeriod: 0n, rungId: 0n,
  });
  const { hash } = await sendEvm(
    owner,
    { address: d.casaPlans, abi: casaPlansAbi, functionName: "createPlan", args: [plan.params as never, plan.bundleCiphertext, plan.envelopes], value: o.fee },
    ownerPlusKeepersWindow(o.fee),
  );
  console.log(`  plan ${plan.planId} (synthetic Bitcoin inputs): createPlan ${explorerTx(hash)}`);
  return plan;
}

/** A keeper opening its own envelope from the PlanSealed event (what a leaking keeper would publish). */
export async function keeperShare(keeper: Identity, planId: Hex): Promise<{ idx: number; share: Hex }> {
  const pl = await getPlan(d, planId);
  const idx = pl.keepers.findIndex((k) => k.toLowerCase() === keeper.evm.toLowerCase());
  if (idx < 0) throw new Error(`${keeper.name} is not in plan ${planId}`);
  const sealed = await planSealed(d, planId);
  const { share } = openShareEnvelope({ keys: keeper.seal!, envelope: hexToBytes(sealed.envelopes[idx]!), planId, idx, commitment: pl.shareCommitments[idx] });
  return { idx, share: `0x${Buffer.from(share).toString("hex")}` };
}

/** Runs eth_call for a contract write and returns the decoded custom error name, or "ok". */
export async function expectRevert(from: Hex, functionName: string, args: unknown[]): Promise<string> {
  try {
    await publicClient().simulateContract({ account: from, address: d.casaPlans, abi: casaPlansAbi, functionName: functionName as never, args: args as never });
    return "ok";
  } catch (err) {
    const e = err as { cause?: { data?: { errorName?: string } }; shortMessage?: string };
    return e.cause?.data?.errorName ?? e.shortMessage ?? String(err);
  }
}
