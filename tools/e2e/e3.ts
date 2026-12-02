// E3 (spec §13.1): a keeper's share surfaces before the plan is released → anyone proves it with
// reportLeak → the keeper is slashed (50% to the reporter, 50% to the owner) → COMPROMISED.
// This permanently deactivates that keeper (default k5); add a replacement with `add-keeper`.
//   LEAK_KEEPER=k5 pnpm --filter @casa/tools e3        (E3_RESUME_PLAN=0x… reuses a plan an earlier run created)
import { formatEther } from "viem";
import { PlanState, casaKeepersAbi, casaPlansAbi } from "@casa/core";
import { explorerTx, getPlan, publicClient, sendEvm } from "@casa/qore";
import { allIdentities, step } from "../spikes/common.js";
import { createSyntheticPlan, d, keeperShare, ownerPlusKeepersWindow } from "./common.js";

const leaker = process.env.LEAK_KEEPER ?? "k5";
const ids = await allIdentities();
const owner = ids.get("owner-main")!;
const keeper = ids.get(`keeper-${leaker}`)!;
const pub = publicClient();
const keeperInfo = () => pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [keeper.evm] });

step(`owner creates a plan (synthetic Bitcoin inputs) that includes ${leaker}`);
const plan = process.env.E3_RESUME_PLAN
  ? { planId: process.env.E3_RESUME_PLAN as `0x${string}` }
  : await createSyntheticPlan(owner, { tag: `e3-${Date.now()}`, keeperNames: ["k1", "k2", "k3", "k4", "k5"], fee: 1_500_000_000_000_000_000n });
if (process.env.E3_RESUME_PLAN) console.log(`  resuming plan ${plan.planId}`);
const bondBefore = (await keeperInfo()).bond;

step(`${leaker} leaks: opens its envelope and publishes the share before any trigger`);
const { idx, share } = await keeperShare(keeper, plan.planId);
console.log(`  share ${idx}: ${share.slice(0, 18)}… (${(share.length - 2) / 2} bytes)`);

step("the owner (any reporter would do) proves the leak");
const { hash } = await sendEvm(owner, { address: d.casaPlans, abi: casaPlansAbi, functionName: "reportLeak", args: [plan.planId, idx, share] }, ownerPlusKeepersWindow());
console.log(`  reportLeak ${explorerTx(hash)}`);

const pl = await getPlan(d, plan.planId);
const info = await keeperInfo();
const owedKeepers = (await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "owed", args: [owner.evm] })) as bigint;
const checks: [string, boolean][] = [
  ["plan COMPROMISED", pl.state === PlanState.COMPROMISED],
  [`${leaker} deactivated`, !info.active],
  [`${leaker} bond slashed to 0`, info.bond === 0n],
  ["reporter + owner owed the whole bond", owedKeepers === bondBefore],
  ["fee pool refunded", pl.feesHeld === 0n],
];
for (const [n, ok] of checks) console.log(`  ${n}: ${ok ? "✓" : "✗"}`);

step("owner withdraws slashing proceeds and the refunded fees");
const a = await sendEvm(owner, { address: d.casaKeepers, abi: casaKeepersAbi, functionName: "withdraw" }, ownerPlusKeepersWindow());
const b = await sendEvm(owner, { address: d.casaPlans, abi: casaPlansAbi, functionName: "withdrawFees" }, ownerPlusKeepersWindow());
console.log(`  ${formatEther(owedKeepers)} QOR from CasaKeepers ${explorerTx(a.hash)}; fees ${explorerTx(b.hash)}`);

const ok = checks.every(([, v]) => v);
console.log(`\nE3: ${ok ? "PASS" : "FAIL"}  planId ${plan.planId}. ${leaker} is now inactive: run \`pnpm --filter @casa/tools add-keeper k6\`.`);
process.exit(ok ? 0 : 1);
