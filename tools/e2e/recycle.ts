// Moves signet test coins from a USED harbor back to the exposed source, so another live run has a
// coin to protect. Testnet only: signet keys from the identity directory, never mainnet.
//   pnpm --filter @casa/tools recycle -- <harbor-label>      (e.g. owner-harbor-1796242690449)
// It reuses the revocation builder (a plain sweep of every confirmed UTXO to one address) and
// refuses a harbor that is the current one (harbor.current), so it never empties a live harbor.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { addressUtxos, broadcast, buildRevocation, loadBtcKey, revocationFeeRate } from "@casa/btc";
import { loadConfig } from "@casa/qore";
import { esplora } from "../spikes/common.js";

const label = process.argv.filter((a) => a !== "--")[2];
if (!label || !/^owner-harbor(-[0-9]{1,13})?$/.test(label)) throw new Error("usage: recycle <owner-harbor label>");
const currentFile = join(loadConfig().identityDir, "harbor.current");
const current = existsSync(currentFile) ? readFileSync(currentFile, "utf8").trim() : "owner-harbor";
if (label === current) throw new Error(`${label} is the current harbor; run \`casa harbor new\` first`);

const e = esplora();
const harbor = loadBtcKey(label);
const source = loadBtcKey("owner-source");
const utxos = await addressUtxos(harbor.address, e, { confirmedOnly: true });
if (!utxos.length) throw new Error(`no confirmed coins at ${harbor.address}`);
const feeRate = await revocationFeeRate(e);
const tx = buildRevocation({ utxos, srcKey: harbor.key, to: source.address, feeRateSatVb: feeRate });
const txid = await broadcast(tx.txHex, e);
console.log(JSON.stringify({ from: harbor.address, to: source.address, value: tx.value.toString(), feeSats: tx.feeSats.toString(), txid, link: `https://mempool.space/signet/tx/${txid}` }, null, 2));
