// E1 (spec §13.1): panic path end to end on qorechain-diana + signet.
//   create → 5 keeper ACKs → ML-DSA panic → 3 shares → RELEASED → signet tx to the harbor → confirmed
//   pnpm --filter @casa/tools e1
//   E1_RESUME_PLAN=0x… resumes a plan created by an earlier run (keepers restart, then RELEASED → broadcast)
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { addressUtxos, txStatus } from "@casa/btc";
import { PlanState } from "@casa/core";
import { balanceUqor, explorerTx, fmtQor, getPlan, loadDeploymentsFile, qor, sendNative } from "@casa/qore";
import type { Hex } from "viem";
import { REPO_ROOT, allBtcKeys, allIdentities, esplora, step } from "../spikes/common.js";

const e = esplora();
const d = loadDeploymentsFile();
const ids = await allIdentities();
const btc = allBtcKeys();
const tsx = join(REPO_ROOT, "node_modules", ".bin", "tsx");
const cli = (args: string[]) => spawnSync(tsx, [join(REPO_ROOT, "apps/cli/src/main.ts"), ...args], { encoding: "utf8", cwd: REPO_ROOT });

step("preflight");
const srcUtxos = await addressUtxos(btc.get("owner-source")!.address, e);
const feeOk = (await addressUtxos(btc.get("k1-fee")!.address, e)).some((u) => u.value >= 20_000n);
console.log(`  owner-source: ${srcUtxos.length} UTXO(s); k1 fee wallet ready: ${feeOk}`);
if (!srcUtxos.length || !feeOk) {
  console.log("  Fund owner-source and k1-fee from a signet faucet first (see docs/PHASES.md).");
  process.exit(2);
}
const owner = ids.get("owner-main")!;
const need = qor(3);
const have = await balanceUqor(owner.cosmos);
if (have < need) {
  const res = await sendNative(ids.get("treasury-main")!, [{
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: { fromAddress: ids.get("treasury-main")!.cosmos, toAddress: owner.cosmos, amount: [{ denom: "uqor", amount: (need - have).toString() }] },
  }]);
  console.log(`  owner topped up by ${fmtQor(need - have)}: ${explorerTx(res.txHash)}`);
}
const reg = cli(["register"]);
console.log(`  ${reg.stdout.trim() || reg.stderr.trim()}`);

const KEEPERS = (process.env.CASA_KEEPERS ?? "k1,k2,k3,k4,k5").split(",");
step(`start keepers ${KEEPERS.join(", ")}`);
const logDir = join(REPO_ROOT, "state", "logs");
mkdirSync(logDir, { recursive: true });
const procs: ChildProcess[] = [];
for (const k of KEEPERS) {
  const p = spawn(tsx, [join(REPO_ROOT, "apps/keeper/src/main.ts")], { cwd: REPO_ROOT, env: { ...process.env, KEEPER_NAME: k } });
  const out = createWriteStream(join(logDir, `${k}.log`), { flags: "a" });
  p.stdout!.pipe(out);
  p.stderr!.pipe(out);
  procs.push(p);
}
const stopAll = () => procs.forEach((p) => p.kill());
process.on("exit", stopAll);
await new Promise((r) => setTimeout(r, 20_000));

const resume = process.env.E1_RESUME_PLAN as Hex | undefined;
let planId: Hex;
if (resume) {
  planId = resume;
  step(`resuming plan ${planId}`);
} else {
  step("owner creates the plan (policy MONITOR, trigger PANIC, 3-of-5, fee 1.5 QOR)");
  const created = cli(["plan", "create", "--keepers", KEEPERS.join(","), "--policy", "monitor", "--triggers", "panic", "--fee", "1.5"]);
  console.log(created.stdout.trim());
  if (created.status !== 0) throw new Error(created.stderr);
  planId = /planId (0x[0-9a-f]{64})/.exec(created.stdout)![1] as Hex;
}

const ports = KEEPERS.map((k) => 9100 + Number(k.replace(/\D/g, "")));
async function health(port: number) {
  return (await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json()).catch(() => null)) as any;
}
if (!resume) {
step("waiting for 5 keeper ACKs");
for (let t = 0; t < 60; t++) {
  const acks = (await Promise.all(ports.map(health))).filter((h) => h?.assignedPlans?.some((p: any) => p.planId === planId && p.acked)).length;
  process.stdout.write(`\r  ${acks}/5 acked`);
  if (acks === 5) break;
  await new Promise((r) => setTimeout(r, 5000));
}
console.log();

step("owner panics (ML-DSA-87)");
const panic = cli(["panic", planId, "--yes"]);
console.log(panic.stdout.trim());
if (panic.status !== 0) throw new Error(panic.stderr);
}

step("waiting for RELEASED");
for (let t = 0; t < 120; t++) {
  const pl = await getPlan(d, planId);
  process.stdout.write(`\r  ${pl.stateName}, ${pl.sharesPosted}/${pl.threshold} shares`);
  if (pl.state === PlanState.RELEASED) break;
  if (t === 119) throw new Error(`plan not RELEASED after 6 minutes (${pl.stateName}, ${pl.sharesPosted}/${pl.threshold}); see state/logs/`);
  await new Promise((r) => setTimeout(r, 3000));
}
console.log();

step("waiting for the keeper broadcast and a signet confirmation");
let txid: string | undefined;
for (let t = 0; t < 120 && !txid; t++) {
  for (const port of ports) {
    const mark = (await health(port))?.assignedPlans?.find((p: any) => p.planId === planId);
    if (mark?.executed && mark.executed !== "already-moved") txid = mark.executed;
  }
  if (!txid) await new Promise((r) => setTimeout(r, 5000));
}
if (!txid) throw new Error("no keeper broadcast within 10 minutes; see state/logs/");
console.log(`  https://mempool.space/signet/tx/${txid}`);
for (let t = 0; t < 120; t++) {
  const s = await txStatus(txid, e);
  if (s.confirmed) {
    console.log(`  confirmed in block ${s.blockHeight}`);
    console.log(`\nE1: PASS  planId ${planId}`);
    stopAll();
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, 30_000));
}
console.log("\nE1: broadcast done, confirmation still pending");
stopAll();
