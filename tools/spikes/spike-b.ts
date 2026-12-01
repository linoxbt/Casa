// Spike B (spec §17): on signet, pre-sign the owner's source UTXOs with SIGHASH_SINGLE|ANYONECANPAY
// to the harbor, append keeper k1's fee input and change, broadcast, wait for a confirmation.
//   pnpm --filter @casa/tools spike-b
import { outputsCommitment } from "@casa/core";
import {
  addressUtxos,
  attachFeeAndFinalize,
  broadcast,
  checkHarbor,
  presign,
  recommendedFeeRate,
  scanAddress,
  tipHeight,
  txStatus,
} from "@casa/btc";
import { allBtcKeys, esplora, step } from "./common.js";

const e = esplora();
const keys = allBtcKeys();
const src = keys.get("owner-source")!;
const harbor = keys.get("owner-harbor")!;
const fee = keys.get("k1-fee")!;

step(`source ${src.address}`);
const report = await scanAddress(src.address, e);
console.log(`  ${report.status}, ${report.utxos.length} UTXO(s), ${report.totalSats} sats`);
if (report.utxos.length === 0) {
  console.log("  Fund the source from a signet faucet, then run again.");
  process.exit(2);
}
step(`harbor ${harbor.address}`);
const h = await checkHarbor(harbor.address, [src.address], e);
if (!h.ok) throw new Error(`harbor refused: ${h.reasons.join("; ")}`);
console.log("  fresh P2WPKH, no history");

const feeUtxos = (await addressUtxos(fee.address, e)).filter((u) => u.value >= 20_000n);
step(`keeper fee wallet ${fee.address}: ${feeUtxos.length} usable UTXO(s)`);
if (feeUtxos.length === 0) {
  console.log("  Fund the keeper fee wallet with at least 20,000 sats, then run again.");
  process.exit(2);
}

step("owner pre-signs (SIGHASH_SINGLE|ANYONECANPAY, zero fee)");
const pre = presign({ utxos: report.utxos, srcKey: src.key, harbor: harbor.address });
const commitment = outputsCommitment(pre.outputs);
console.log(`  ${pre.outputs.length} pair(s), outputsCommitment ${commitment}`);

step("keeper attaches its fee input and change, then broadcasts");
const rate = await recommendedFeeRate(e);
const fin = attachFeeAndFinalize({
  partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: commitment,
  feeUtxo: feeUtxos[0]!, feeKey: fee.key, changeAddress: fee.address, feeRateSatVb: rate,
});
console.log(`  fee ${fin.feeSats} sats at ${fin.feeRate.toFixed(2)} sat/vB (vsize ${fin.vsize})`);
const txid = await broadcast(fin.txHex, e);
console.log(`  broadcast: https://mempool.space/signet/tx/${txid}`);

step("waiting for a confirmation (signet blocks are about 10 minutes)");
const deadline = Date.now() + 45 * 60_000;
while (Date.now() < deadline) {
  const s = await txStatus(txid, e);
  if (s.confirmed) {
    const tip = await tipHeight(e);
    console.log(`  confirmed in block ${s.blockHeight} (${tip - s.blockHeight! + 1} confirmation(s))`);
    console.log("\nSPIKE B: PASS");
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, 30_000));
}
console.log("\nSPIKE B: broadcast accepted, not yet confirmed. Re-check the link above.");
