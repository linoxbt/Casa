// Creates (or loads) every identity and signet key, then prints public addresses, balances and
// registration status. Never prints secrets.   pnpm --filter @casa/tools ids
import { balanceUqor, fmtQor, kemRegistration, pqcRegistration, windowStatus } from "@casa/qore";
import { addressUtxos } from "@casa/btc";
import { allBtcKeys, allIdentities, esplora } from "./common.js";

const ids = await allIdentities();
console.log("QoreChain identities (qorechain-diana):");
for (const [label, id] of ids) {
  const [bal, pq, win] = await Promise.all([
    balanceUqor(id.cosmos).catch(() => -1n),
    pqcRegistration(id).catch(() => ({ registered: false, matches: false })),
    windowStatus(id).catch(() => null),
  ]);
  const kem = id.seal ? await kemRegistration(id).catch(() => ({ registered: false, matches: false })) : undefined;
  console.log(
    `  ${label.padEnd(14)} ${id.cosmos}  ${id.evm}  ${bal < 0n ? "unfunded" : fmtQor(bal).padEnd(14)}` +
      `  ML-DSA:${pq.registered ? (pq.matches ? "✓" : "MISMATCH") : "–"}` +
      (kem === undefined ? "" : `  KEM:${kem.registered ? (kem.matches ? "✓" : "MISMATCH") : "–"}`) +
      `  window:${win?.live ? `${win.remainingBlocks} blk/${win.remainingTxs} tx` : "–"}`,
  );
}
console.log("\nSignet keys:");
for (const [label, k] of allBtcKeys()) {
  const utxos = await addressUtxos(k.address, esplora()).catch(() => []);
  const sats = utxos.reduce((s, u) => s + u.value, 0n);
  console.log(`  ${label.padEnd(14)} ${k.address}  ${utxos.length} UTXO(s), ${sats} sats`);
}
