// Phase 3, last step: each keeper bonds into CasaKeepers (spec §4, §6.2).
//   tops keepers up from the treasury → opens a window scoped to CasaKeepers + CasaPlans that
//   covers the bond → register(keccak256(ML-KEM key)) with value = minBond → checks isActive.
//   pnpm --filter @casa/tools register-keepers
import { readFileSync } from "node:fs";
import { formatEther } from "viem";
import { casaKeepersAbi, parseDeployments } from "@casa/core";
import {
  balanceUqor,
  explorerTx,
  fmtQor,
  kemKeyHash,
  kemRegistration,
  keeperWindow,
  publicClient,
  sendEvm,
  sendNative,
} from "@casa/qore";
import { allIdentities, step } from "../spikes/common.js";

const d = parseDeployments(JSON.parse(readFileSync(process.env.CASA_DEPLOYMENTS!, "utf8")));
const pub = publicClient();
const ids = await allIdentities();
const treasury = ids.get("treasury-main")!;
const keepers = [1, 2, 3, 4, 5].map((i) => ids.get(`keeper-k${i}`)!);
const minBond = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "minBond" });
const bondUqor = minBond / 1_000_000_000_000n;
const target = bondUqor + 600_000n; // bond + 0.6 QOR for windows and gas
step(`CasaKeepers ${d.casaKeepers}: minBond ${formatEther(minBond)} QOR`);

const todo = [];
for (const k of keepers) {
  const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [k.evm] });
  if (info.registeredAt !== 0n) {
    console.log(`  ${k.name}: already registered (active ${info.active}, bond ${formatEther(info.bond)} QOR)`);
    continue;
  }
  todo.push(k);
}

const topUps = [];
for (const k of todo) {
  const bal = await balanceUqor(k.cosmos);
  if (bal < target) topUps.push({ k, amount: target - bal });
}
if (topUps.length) {
  const total = topUps.reduce((s, t) => s + t.amount, 0n);
  step(`treasury tops up ${topUps.length} keeper(s): ${fmtQor(total)} (treasury holds ${fmtQor(await balanceUqor(treasury.cosmos))})`);
  const res = await sendNative(
    treasury,
    topUps.map((t) => ({
      typeUrl: "/cosmos.bank.v1beta1.MsgSend",
      value: { fromAddress: treasury.cosmos, toAddress: t.k.cosmos, amount: [{ denom: "uqor", amount: t.amount.toString() }] },
    })),
  );
  console.log(`  ${explorerTx(res.txHash)}`);
}

for (const k of todo) {
  step(`${k.name} ${k.evm}`);
  const kem = await kemRegistration(k);
  if (!kem.registered || !kem.matches) throw new Error(`${k.name}: KEM key on chain doesn't match its seal keys; run spike-a first`);
  const hash = kemKeyHash(k.seal!.mlkemPublicKey);
  const { hash: tx } = await sendEvm(
    k,
    { address: d.casaKeepers, abi: casaKeepersAbi, functionName: "register", args: [hash], value: minBond },
    keeperWindow(d, minBond),
  );
  const active = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "isActive", args: [k.evm] });
  console.log(`  register(${hash.slice(0, 10)}…) ${explorerTx(tx)}  active=${active}`);
}

step("keeper set");
const all = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "allKeepers" });
for (const a of all) {
  const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [a] });
  console.log(`  ${a}  bond ${formatEther(info.bond)} QOR  active ${info.active}  kem ${info.kemKeyHash.slice(0, 10)}…`);
}
