// E2 (spec §13.1): Coalmine rung path with a PRE_AUTHORIZED (demo) plan.
//   plan (rung trigger) → keeper ACKs → rung activated → solved → commit/reveal with ML-DSA-87
//   → onRungBroken → TRIGGERED (20-block grace) → shares → RELEASED → signet broadcast → confirmed
// Uses a fresh test rung unless E2_RUNG is set, so rungs 1 and 2 stay untouched for the demo.
//   pnpm --filter @casa/tools e2
import { addressUtxos, txStatus } from "@casa/btc";
import { PlanState } from "@casa/core";
import type { Hex } from "viem";
import { allBtcKeys, esplora, step } from "../spikes/common.js";
import { claimRung } from "../coalmine/claim.js";
import { createTestRung } from "./test-rung.js";
import { KEEPERS, cli, startKeepers, waitAcks, waitExecuted, waitState } from "./keepers.js";

const e = esplora();
const btc = allBtcKeys();
step("preflight");
const src = await addressUtxos(btc.get("owner-source")!.address, e);
const fees = await Promise.all(KEEPERS.map((k) => addressUtxos(btc.get(`${k}-fee`)?.address ?? "", e).catch(() => [])));
const funded = fees.filter((u) => u.some((x) => x.value >= 20_000n)).length;
console.log(`  owner-source ${src.length} UTXO(s); keeper fee wallets funded: ${funded}/${KEEPERS.length}`);
if (!src.length || funded === 0) {
  console.log("  Needs signet funds in owner-source and at least one keeper fee wallet.");
  process.exit(2);
}

const rungId = process.env.E2_RUNG ? BigInt(process.env.E2_RUNG) : await createTestRung();
const keepers = startKeepers();
await new Promise((r) => setTimeout(r, 20_000));

step(`owner creates a PRE_AUTHORIZED plan on rung ${rungId} (demo policy)`);
const created = cli(["plan", "create", "--keepers", KEEPERS.join(","), "--policy", "preauth", "--triggers", "rung", "--rung", rungId.toString(), "--fee", process.env.E2E_FEE_QOR ?? "0.3", "--demo"]);
console.log(created.stdout.trim());
if (created.status !== 0) throw new Error(created.stderr);
const planId = /planId (0x[0-9a-f]{64})/.exec(created.stdout)![1] as Hex;
await waitAcks(keepers.health, planId, KEEPERS.length);

step("Coalmine: activate, solve, commit, reveal (CLASSICAL_BENCHMARK, not a quantum result)");
const claim = await claimRung({ rungId, activate: true });

step("anyone applies the policy: onRungBroken");
const trig = cli(["trigger", planId]);
console.log(`  ${trig.stdout.trim() || trig.stderr.trim()}`);

step("grace period, then shares → RELEASED");
await waitState(planId, PlanState.RELEASED);

step("keeper broadcast and signet confirmation");
const txid = await waitExecuted(keepers.health, planId);
console.log(`  https://mempool.space/signet/tx/${txid}`);
for (let t = 0; t < 120; t++) {
  const s = await txStatus(txid, e);
  if (s.confirmed) {
    console.log(`  confirmed in block ${s.blockHeight}`);
    console.log(`\nE2: PASS  planId ${planId}, rung ${rungId} solved in ${(claim.solveMs / 1000).toFixed(1)} s`);
    keepers.stop();
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, 30_000));
}
console.log("\nE2: broadcast done, confirmation pending");
keepers.stop();
