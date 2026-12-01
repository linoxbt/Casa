// Distributes testnet QOR from the treasury (funded at dashboard.qorechain.io/faucet) to every
// other identity. Registers the treasury's ML-DSA-87 key first: bank sends are hybrid-signed.
//   pnpm --filter @casa/tools fund            # default amounts
//   FUND_KEEPER_QOR=12 FUND_OWNER_QOR=15 pnpm --filter @casa/tools fund
import { balanceUqor, ensurePqcRegistered, explorerTx, fmtQor, qor, sendNative } from "@casa/qore";
import { allIdentities, step } from "./common.js";

const want: Record<string, bigint> = {
  "deployer-main": qor(process.env.FUND_DEPLOYER_QOR ?? 8),
  "owner-main": qor(process.env.FUND_OWNER_QOR ?? 15),
  "solver-main": qor(process.env.FUND_SOLVER_QOR ?? 3),
  ...Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`keeper-k${i}`, qor(process.env.FUND_KEEPER_QOR ?? 12)])),
};

const ids = await allIdentities();
const treasury = ids.get("treasury-main")!;
const have = await balanceUqor(treasury.cosmos).catch(() => 0n);
step(`treasury ${treasury.cosmos} holds ${fmtQor(have)}`);
if (have === 0n) {
  console.log("Fund it at https://dashboard.qorechain.io/faucet (100 QOR per sign-in per 24 h), then run again.");
  process.exit(2);
}

step("register the treasury's ML-DSA-87 key (classical-only tx)");
const reg = await ensurePqcRegistered(treasury);
console.log(reg ? `  registered: ${explorerTx(reg.txHash)}` : "  already registered");

const sends = [];
for (const [label, target] of Object.entries(want)) {
  const id = ids.get(label)!;
  const bal = await balanceUqor(id.cosmos).catch(() => 0n);
  if (bal >= target) continue;
  sends.push({ label, to: id.cosmos, amount: target - bal });
}
const total = sends.reduce((s, x) => s + x.amount, 0n);
step(`top-ups needed: ${sends.length}, total ${fmtQor(total)}`);
if (total + qor(1) > (await balanceUqor(treasury.cosmos))) {
  console.log("Not enough in the treasury for every top-up plus fees. Claim again from the faucet, or lower FUND_* amounts.");
  process.exit(3);
}
const messages = sends.map((s) => ({
  typeUrl: "/cosmos.bank.v1beta1.MsgSend",
  value: { fromAddress: treasury.cosmos, toAddress: s.to, amount: [{ denom: "uqor", amount: s.amount.toString() }] },
}));
if (messages.length) {
  const res = await sendNative(treasury, messages);
  for (const s of sends) console.log(`  ${s.label.padEnd(14)} +${fmtQor(s.amount)}`);
  console.log(`  ${explorerTx(res.txHash)}`);
}
