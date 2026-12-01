// Creates a test-only Coalmine rung (id 3+) from the deployer (the registry's curator), so E2 and
// claim tests never consume rungs 1 and 2, which are kept for the demo recording.
//   pnpm --filter @casa/tools test-rung
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { coalmineRegistryAbi } from "@casa/core";
import { closeWindow, explorerTx, loadDeploymentsFile, sendEvm } from "@casa/qore";
import { REPO_ROOT, allIdentities, step } from "../spikes/common.js";

export async function createTestRung(): Promise<bigint> {
  const d = loadDeploymentsFile();
  const deployer = (await allIdentities()).get("deployer-main")!;
  const j = JSON.parse(readFileSync(join(REPO_ROOT, "tools/coalmine/rung-40.json"), "utf8"));
  const curve = { p: BigInt(j.p), a: BigInt(j.a), b: BigInt(j.b), n: BigInt(j.n), gx: BigInt(j.Gx), gy: BigInt(j.Gy) };
  const { hash, receipt } = await sendEvm(
    deployer,
    { address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "createRung", args: [curve, Number(j.bits), 0, 2n, 600n] },
    { targets: [d.coalmineRegistry], blocks: 300n, maxTxs: 2n, gasPerTx: 2_500_000n, maxFeePerGasWei: 250_000_000_000n, refreshBelowBlocks: 100n, refreshBelowTxs: 1n },
  );
  await closeWindow(deployer);
  const { publicClient } = await import("@casa/qore");
  const id = (await publicClient().readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungCount" })) as bigint;
  step(`test rung ${id} created: ${explorerTx(hash)} (block ${receipt.blockNumber})`);
  return id;
}

if (import.meta.url === `file://${process.argv[1]}`) await createTestRung();
