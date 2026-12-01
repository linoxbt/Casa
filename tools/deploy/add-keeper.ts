// Adds a keeper (e.g. k6 after E3 slashed k5): identity, funding from the treasury, ML-DSA-87 and
// ML-KEM registration, recipient card, bond, signet fee key.
//   pnpm --filter @casa/tools add-keeper k6
import { formatEther } from "viem";
import { loadOrCreateBtcKey } from "@casa/btc";
import { casaKeepersAbi } from "@casa/core";
import {
  balanceUqor,
  ensureKemRegistered,
  ensurePqcRegistered,
  explorerTx,
  fmtQor,
  kemKeyHash,
  keeperWindow,
  loadDeploymentsFile,
  loadOrCreateIdentity,
  publicClient,
  publishCard,
  sendEvm,
  sendNative,
} from "@casa/qore";
import { allIdentities, step } from "../spikes/common.js";

const name = process.argv[2];
if (!name || !/^k\d+$/.test(name)) throw new Error("usage: add-keeper kN");
const d = loadDeploymentsFile();
const pub = publicClient();
const keeper = await loadOrCreateIdentity("keeper", name);
const fee = loadOrCreateBtcKey(`${name}-fee`);
step(`${name}: ${keeper.cosmos} / ${keeper.evm}; signet fee wallet ${fee.address}`);

const minBond = (await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "minBond" })) as bigint;
const target = minBond / 1_000_000_000_000n + 600_000n;
const bal = await balanceUqor(keeper.cosmos).catch(() => 0n);
if (bal < target) {
  const treasury = (await allIdentities()).get("treasury-main")!;
  const res = await sendNative(treasury, [{
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: { fromAddress: treasury.cosmos, toAddress: keeper.cosmos, amount: [{ denom: "uqor", amount: (target - bal).toString() }] },
  }]);
  console.log(`  funded ${fmtQor(target - bal)}: ${explorerTx(res.txHash)}`);
}
const pq = await ensurePqcRegistered(keeper);
console.log(`  ML-DSA-87: ${pq ? explorerTx(pq.txHash) : "already registered"}`);
const kem = await ensureKemRegistered(keeper);
console.log(`  ML-KEM-1024: ${kem ? explorerTx(kem.txHash) : "already registered"}`);
console.log(`  card: ${publishCard(keeper).path}`);
const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [keeper.evm] });
if (info.registeredAt === 0n) {
  const { hash } = await sendEvm(keeper, { address: d.casaKeepers, abi: casaKeepersAbi, functionName: "register", args: [kemKeyHash(keeper.seal!.mlkemPublicKey)], value: minBond }, keeperWindow(d, minBond));
  console.log(`  register (bond ${formatEther(minBond)} QOR): ${explorerTx(hash)}`);
}
console.log(`  active: ${await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "isActive", args: [keeper.evm] })}`);
