// Demo attacker (spec §15, §19 DEMO_ATTACKER_DELAY_SEC). Testnet only. Holds a copy of the owner's
// exposed signet source key, counts down, then tries to sweep the source address.
// Without --live it only reports what it would broadcast. Every line it prints is a demo event.
//   pnpm --filter @casa/tools attacker [-- --live]
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { AlreadyMovedError, MempoolConflictError, addressUtxos, broadcast, loadBtcKey, loadOrCreateBtcKey, recommendedFeeRate } from "@casa/btc";
import { REPO_ROOT, esplora } from "../spikes/common.js";
import { demoEvent, sweepAttempt } from "./attacker-core.js";

const live = process.argv.includes("--live");
const delay = Number(process.env.DEMO_ATTACKER_DELAY_SEC ?? 60);
const e = esplora();
const stolenKey = loadBtcKey("owner-source"); // the attacker's copy of the exposed key
const loot = loadOrCreateBtcKey("attacker-loot");
mkdirSync(join(REPO_ROOT, "state"), { recursive: true });
const emit = (ev: ReturnType<typeof demoEvent>) => {
  const line = JSON.stringify(ev, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  console.log(line);
  appendFileSync(join(REPO_ROOT, "state", "demo-events.jsonl"), line + "\n");
};

for (let left = delay; left > 0; left -= 10) {
  emit(demoEvent("AttackerCountdown", { secondsLeft: left, target: stolenKey.address }));
  await new Promise((r) => setTimeout(r, Math.min(10, left) * 1000));
}

const utxos = await addressUtxos(stolenKey.address, e);
const attempt = sweepAttempt({ utxos, key: stolenKey.key, to: loot.address, feeRateSatVb: await recommendedFeeRate(e) });
if (attempt.result === "address empty") {
  emit(demoEvent("AttackerSweep", { result: "address empty", target: stolenKey.address }));
} else if (!live) {
  emit(demoEvent("AttackerSweep", { result: "would sweep (dry run)", utxos: attempt.utxos, sats: attempt.sats, target: stolenKey.address }));
} else {
  try {
    const txid = await broadcast(attempt.txHex, e);
    emit(demoEvent("AttackerSweep", { result: "SWEPT: evacuation lost the race", txid, sats: attempt.sats }));
  } catch (err) {
    const empty = err instanceof AlreadyMovedError || err instanceof MempoolConflictError;
    emit(demoEvent("AttackerSweep", { result: empty ? "address empty (coins already moved)" : `failed: ${(err as Error).message}`, target: stolenKey.address }));
  }
}
