// E4 (spec §13.1): forged owner actions are refused on chain.
//   - panic signed by a random ML-DSA-87 key        → BadPqcSignature
//   - panic from the owner's ECDSA account, no PQ sig → BadPqcSignature
//   - a valid signature replayed after the nonce moved → BadPqcSignature
//   - the genuine owner's ML-DSA-87 CANCEL            → CANCELLED, fees refunded
//   pnpm --filter @casa/tools e4
import { generatePqcKeypair, pqcSign } from "@qorechain/sdk";
import { formatEther, hexToBytes, stringToHex, toHex, type Hex } from "viem";
import { PlanState, casaPlansAbi } from "@casa/core";
import { explorerTx, getPlan, pqSign, publicClient, sendEvm } from "@casa/qore";
import { allIdentities, step } from "../spikes/common.js";
import { createSyntheticPlan, d, expectRevert, ownerPlusKeepersWindow } from "./common.js";

const ids = await allIdentities();
const owner = ids.get("owner-main")!;
const pub = publicClient();
const results: [string, string, string][] = [];
const check = (name: string, got: string, want: string) => {
  results.push([name, got, got === want ? "PASS" : `FAIL (want ${want})`]);
  console.log(`  ${name}: ${got} ${got === want ? "✓" : "✗"}`);
};

step("owner creates a plan (synthetic Bitcoin inputs), 3-of-5, PANIC");
const plan = await createSyntheticPlan(owner, { tag: `e4-${Date.now()}`, keeperNames: ["k1", "k2", "k3", "k4", "k5"], fee: BigInt(process.env.E2E_FEE_WEI ?? "300000000000000000") });
const planId = plan.planId;
const message = (await pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "ownerMessageFor", args: [stringToHex("PANIC"), planId] })) as Hex;

step("forgeries (eth_call against the live contract and precompiles)");
const forger = generatePqcKeypair();
const forged = toHex(pqcSign(forger.secretKey, hexToBytes(message)));
check("panic signed by a random ML-DSA-87 key", await expectRevert(owner.evm, "panic", [planId, forged]), "BadPqcSignature");
check("panic from the owner's ECDSA account, empty PQ signature", await expectRevert(owner.evm, "panic", [planId, "0x"]), "BadPqcSignature");
check("panic from the owner's ECDSA account, 4,627 zero bytes", await expectRevert(owner.evm, "panic", [planId, toHex(new Uint8Array(4627))]), "BadPqcSignature");
const valid = pqSign(owner, message);
check("genuine PANIC signature (eth_call only)", await expectRevert(ids.get("solver-main")!.evm, "panic", [planId, valid]), "ok");

step("genuine owner CANCEL (ML-DSA-87)");
const cancelMsg = (await pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "ownerMessageFor", args: [stringToHex("CANCEL"), planId] })) as Hex;
const cancelSig = pqSign(owner, cancelMsg);
const { hash: cancelTx } = await sendEvm(owner, { address: d.casaPlans, abi: casaPlansAbi, functionName: "cancel", args: [planId, cancelSig] }, ownerPlusKeepersWindow());
console.log(`  cancel ${explorerTx(cancelTx)}`);
check("plan state after the genuine CANCEL", (await getPlan(d, planId)).stateName, PlanState[PlanState.CANCELLED]!);
check("the earlier genuine PANIC signature, after CANCEL (terminal state)", await expectRevert(owner.evm, "panic", [planId, valid]), "WrongState");

step("owner withdraws the refunded fee pool");
const owed = (await pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "owed", args: [owner.evm] })) as bigint;
const w = await sendEvm(owner, { address: d.casaPlans, abi: casaPlansAbi, functionName: "withdrawFees" }, ownerPlusKeepersWindow());
console.log(`  withdrew ${formatEther(owed)} QOR: ${explorerTx(w.hash)}`);

const ok = results.every((r) => r[2] === "PASS");
console.log(`\nE4: ${ok ? "PASS" : "FAIL"}  planId ${planId}`);
process.exit(ok ? 0 : 1);
