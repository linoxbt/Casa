// Phase 3 deploy (spec §6.8, amended in v1.2):
//  1. deployer registers its ML-DSA-87 key (classical-only tx)
//  2. opens a short, UNSCOPED window (contract creation needs one)
//  3. forge script Deploy.s.sol --broadcast (6 txs), which writes deployments/qorechain-diana.json
//  4. closes the window
//  5. checks code and wiring on chain
//   pnpm --filter @casa/tools deploy            (add DRY_RUN=1 to stop after step 2's checks)
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, type Hex } from "viem";
import { casaKeepersAbi, coalmineRegistryAbi, coalmineRungAbi, parseDeployments } from "@casa/core";
import { closeWindow, ensurePqcRegistered, ensureWindow, explorerTx, loadConfig, waitBlocks, balanceUqor, fmtQor } from "@casa/qore";
import { REPO_ROOT, allIdentities, step } from "../spikes/common.js";

const cfg = loadConfig();
const out = join(REPO_ROOT, "deployments", "qorechain-diana.json");
if (existsSync(out)) {
  console.log(`${out} already exists: refusing to deploy over it. Move it away to redeploy.`);
  process.exit(2);
}
const deployer = (await allIdentities()).get("deployer-main")!;
step(`deployer ${deployer.cosmos} / ${deployer.evm}: ${fmtQor(await balanceUqor(deployer.cosmos))}`);

step("1. ML-DSA-87 key");
const reg = await ensurePqcRegistered(deployer);
console.log(`  ${reg ? explorerTx(reg.txHash) : "already registered"}`);

step("2. unscoped window: 600 blocks, 8 txs, up to 3.2M gas at 250 gwei each");
const win = await ensureWindow(deployer, {
  targets: [], blocks: 600n, maxTxs: 8n, gasPerTx: 3_200_000n, maxFeePerGasWei: 250_000_000_000n,
  refreshBelowBlocks: 300n, refreshBelowTxs: 6n,
});
console.log(`  ${win.opened ? explorerTx(win.txHash!) : "live window reused"}: ${win.status.remainingBlocks} blocks, ${win.status.remainingTxs} txs, ${fmtQor(win.status.remainingValue)}`);
if (win.status.allowedTargets.length) throw new Error("window is scoped; contract creation needs an unscoped window");
await waitBlocks(2);
if (process.env.DRY_RUN) process.exit(0);

step("3. forge script --broadcast");
const forge = join(process.env.HOME!, ".foundry", "bin", "forge");
const r = spawnSync(
  forge,
  ["script", "script/Deploy.s.sol", "--rpc-url", cfg.evmRpc, "--broadcast", "--slow"],
  // The key goes in the child's environment, not argv (argv is visible in the process list).
  { cwd: join(REPO_ROOT, "contracts"), encoding: "utf8", env: { ...process.env, FOUNDRY_DISABLE_NIGHTLY_WARNING: "1", DEPLOYER_PRIVATE_KEY: deployer.account.privateKey } },
);
const log = `${r.stdout}\n${r.stderr}`.replaceAll(deployer.account.privateKey.slice(2), "<redacted>");
console.log(log.split("\n").filter((l) => /CasaKeepers|Coalmine|rung|CasaPlans|ONCHAIN|Hash|Contract Address|Error|error|SUCCESS|Paid/.test(l)).join("\n"));
if (r.status !== 0 || !existsSync(out)) {
  console.log("  forge failed; window left open for a retry (`forge script ... --resume`)");
  process.exit(1);
}

step("4. close the deployer window");
const closed = await closeWindow(deployer);
console.log(`  ${closed ? explorerTx(closed) : "already closed"}`);

step("5. verify on chain");
const d = parseDeployments(JSON.parse(readFileSync(out, "utf8")));
const pub = createPublicClient({ transport: http(cfg.evmRpc) });
for (const [name, addr] of Object.entries({ casaKeepers: d.casaKeepers, coalmineRegistry: d.coalmineRegistry, casaPlans: d.casaPlans, coalmineRung: d.coalmineRung, coalmineRungBackup: d.coalmineRungBackup })) {
  const code = await pub.getCode({ address: addr as Hex });
  console.log(`  ${name.padEnd(19)} ${addr}  ${code ? `${(code.length - 2) / 2} bytes` : "NO CODE"}  ${cfg.explorer}/address/${addr}`);
  if (!code) process.exit(1);
}
const plansOf = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "plans" });
const r1 = await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [1n] });
const r2 = await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [2n] });
const s1 = await pub.readContract({ address: d.coalmineRung, abi: coalmineRungAbi, functionName: "state" });
console.log(`  keepers.plans() == CasaPlans: ${plansOf.toLowerCase() === d.casaPlans.toLowerCase()}`);
console.log(`  rungOf(1) == coalmineRung: ${r1.toLowerCase() === d.coalmineRung.toLowerCase()}; rungOf(2) == backup: ${r2.toLowerCase() === d.coalmineRungBackup.toLowerCase()}`);
console.log(`  rung 1 state: ${["DEPLOYED (not activated)", "ACTIVE", "BROKEN"][s1]}`);
