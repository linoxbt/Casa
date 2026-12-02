// E3 (spec §13.1): a keeper's share surfaces before the plan is released → anyone proves it with
// reportLeak → the keeper is slashed (v1.3: the bond is burned, the fee pool forfeited) → COMPROMISED.
// This permanently deactivates that keeper (default k5); add a replacement with `add-keeper`.
//   LEAK_KEEPER=k5 pnpm --filter @casa/tools e3        (E3_RESUME_PLAN=0x… reuses a plan an earlier run created)
import { formatEther } from "viem";
import { PlanState, casaKeepersAbi, casaPlansAbi } from "@casa/core";
import { explorerTx, getPlan, publicClient, sendEvm } from "@casa/qore";
import { allIdentities, step } from "../spikes/common.js";
import { createSyntheticPlan, d, expectRevert, keeperShare, ownerPlusKeepersWindow } from "./common.js";

const leaker = process.env.LEAK_KEEPER ?? "k5";
const ids = await allIdentities();
const owner = ids.get("owner-main")!;
const keeper = ids.get(`keeper-${leaker}`)!;
const pub = publicClient();
const keeperInfo = () => pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [keeper.evm] });

step(`owner creates a plan (synthetic Bitcoin inputs) that includes ${leaker}`);
const plan = process.env.E3_RESUME_PLAN
  ? { planId: process.env.E3_RESUME_PLAN as `0x${string}` }
  : await createSyntheticPlan(owner, { tag: `e3-${Date.now()}`, keeperNames: ["k1", "k2", "k3", "k4", "k5"], fee: BigInt(process.env.E2E_FEE_WEI ?? "300000000000000000") });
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
const burned = (await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "burned" })) as bigint;
const forfeited = (await pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "forfeited" })) as bigint;
const owedOwner = (await pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "owed", args: [owner.evm] })) as bigint;
// v1.3: nobody profits from a slash (the owner dealt the shares and could fake a leak), the plan
// refuses further reports, and the owner forfeits the fee pool.
const other = (await keeperShare(ids.get(`keeper-${leaker === "k1" ? "k2" : "k1"}`)!, plan.planId));
const second = await expectRevert(owner.evm, "reportLeak", [plan.planId, other.idx, other.share]);
const checks: [string, boolean][] = [
  ["plan COMPROMISED", pl.state === PlanState.COMPROMISED],
  [`${leaker} deactivated`, !info.active],
  [`${leaker} bond slashed to 0`, info.bond === 0n],
  ["bond burned, nobody paid", burned >= bondBefore],
  ["fee pool forfeited, not refunded", pl.feesHeld === 0n && forfeited > 0n && owedOwner === 0n],
  [`second leak report on the same plan refused (${second})`, second === "OutsideLeakWindow"],
];
for (const [n, ok] of checks) console.log(`  ${n}: ${ok ? "✓" : "✗"}`);
console.log(`  burned ${formatEther(burned)} QOR in CasaKeepers; forfeited ${formatEther(forfeited)} QOR in CasaPlans`);

const ok = checks.every(([, v]) => v);
console.log(`\nE3: ${ok ? "PASS" : "FAIL"}  planId ${plan.planId}. ${leaker} is now inactive: run \`pnpm --filter @casa/tools add-keeper k6\`.`);
process.exit(ok ? 0 : 1);
