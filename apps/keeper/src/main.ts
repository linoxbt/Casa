#!/usr/bin/env tsx
// casa-keeper (spec §9). One process per keeper:  KEEPER_NAME=k1 pnpm --filter @casa/keeper start
//   casa-keeper            run the daemon
//   casa-keeper status     print the health snapshot once
import { createServer } from "node:http";
import { join } from "node:path";
import { formatEther, hexToBytes, type Hex } from "viem";
import { PlanState, TriggerKind, casaKeepersAbi, casaPlansAbi, coalmineRungAbi } from "@casa/core";
import {
  addressUtxos,
  broadcast,
  checkSourceSpends,
  classifyMissingInputs,
  loadBtcKey,
  parseFeeMultiplier,
  recommendedFeeRate,
  txStatus,
} from "@casa/btc";
import {
  decodeCasaLog,
  ensureWindow,
  getLogsChunked,
  getPlan,
  jitteredBackoffMs,
  kemKeyHash,
  kemRegistration,
  keeperWindow,
  loadDeploymentsFile,
  loadIdentity,
  openShareEnvelope,
  planSealed,
  postedShares,
  pqcRegistration,
  publicClient,
  readCard,
  repoRoot,
  revertReason,
  safeErrorMessage,
  sendEvm,
  sleep,
  verifyKeeperCard,
  windowStatus,
  type CasaEvent,
} from "@casa/qore";
import { bundleOutpoints, executorDelaySec, finalizeEvacuation, rebuildBundle } from "./logic.js";
import { executeEvacuation } from "./execute.js";
import { isTxid, loadState, reconcileAction, saveStateAtomic, type KeeperState, type PlanMark } from "./state.js";

const name = process.env.KEEPER_NAME ?? "k1";
const healthPort = Number(process.env.KEEPER_HEALTH_PORT ?? 9100 + Number(name.replace(/\D/g, "") || 0));
const backoffSec = Number(process.env.KEEPER_EXECUTOR_BACKOFF_SEC ?? 30);
const minFeeUtxo = BigInt(process.env.BTC_MIN_FEE_UTXO_SATS ?? 20_000);
const esplora = { base: process.env.ESPLORA_URL ?? "https://mempool.space/signet/api", fallback: process.env.ESPLORA_FALLBACK_URL || undefined };
const statePath = join(repoRoot(), "state", `keeper-${name}.json`);
const feeFloor = Number(process.env.BTC_FEE_FLOOR_SAT_VB ?? 2);
const evacMultiplier = (() => {
  try {
    return parseFeeMultiplier(process.env.BTC_EVAC_MULTIPLIER, 2);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", action: "startup-failed", msg: `BTC_EVAC_MULTIPLIER: ${(err as Error).message}` }));
    process.exit(1);
  }
})();
const RECONCILE_MS = 30_000;

const d = loadDeploymentsFile();
const pub = publicClient();
const id = await loadIdentity("keeper", name);
const feeKey = (() => { try { return loadBtcKey(`${name}-fee`); } catch { return null; } })();

// ---------------- logging (JSON lines; never secrets) ----------------
function log(level: "info" | "warn" | "error", action: string, fields: Record<string, unknown> = {}) {
  const line = { ts: new Date().toISOString(), level, keeper: name, action, ...fields };
  console.log(JSON.stringify(line, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

// ---------------- state (only progress markers and public acks; written atomically) ----------------
const state: KeeperState = loadState(statePath, () => ({ lastProcessedBlock: String(d.deployedAtBlock - 1), plans: {} }));
function saveState() {
  saveStateAtomic(statePath, state);
}

// ---------------- RPC with retry ----------------
/** getBlockNumber with jittered backoff: a flaky RPC must not kill a handler. */
async function blockNumber(maxAttempts = 8): Promise<bigint> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await pub.getBlockNumber();
    } catch (err) {
      if (attempt + 1 >= maxAttempts) throw err;
      await sleep(jitteredBackoffMs(attempt, 1000, 30_000));
    }
  }
}

/** Waits for block n, riding out RPC errors (with backoff) for as long as it takes. */
async function waitForBlock(n: bigint) {
  let failures = 0;
  for (;;) {
    let head: bigint;
    try {
      head = await pub.getBlockNumber();
      failures = 0;
    } catch (err) {
      if (failures++ % 10 === 0) log("warn", "rpc", { msg: safeErrorMessage(err, 160), waitingFor: n });
      await sleep(jitteredBackoffMs(Math.min(failures, 6), 1000, 30_000));
      continue;
    }
    if (head >= n) return;
    await sleep(1000);
  }
}

// ---------------- startup checks (§9.2, fail closed) ----------------
async function startupChecks(): Promise<void> {
  const pq = await pqcRegistration(id);
  if (!pq.registered || !pq.matches) throw new Error("ML-DSA-87 key not registered or doesn't match the local key");
  const kem = await kemRegistration(id);
  if (!kem.registered || !kem.matches) throw new Error("ML-KEM key on chain doesn't match the local QoreSeal keys");
  const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [id.evm] });
  if (!info.active) throw new Error("not an active keeper in CasaKeepers");
  if (info.kemKeyHash.toLowerCase() !== kemKeyHash(id.seal!.mlkemPublicKey).toLowerCase()) throw new Error("kemKeyHash in CasaKeepers doesn't match the local KEM key");
  await verifyKeeperCard(readCard(name), { address: id.cosmos, expectedKemKeyHash: info.kemKeyHash });
  const w = await ensureWindow(id, keeperWindow(d));
  log("info", "window", { opened: w.opened, txHash: w.txHash, blocksLeft: w.status.remainingBlocks, txsLeft: w.status.remainingTxs });
  const fee = await feeUtxoSats();
  if (fee < minFeeUtxo) log("warn", "fee-wallet", { msg: `no signet UTXO ≥ ${minFeeUtxo} sats: this keeper can post shares but won't broadcast`, address: feeKey?.address });
  log("info", "startup", { evm: id.evm, bond: formatEther(info.bond), feeUtxoSats: fee });
}

async function feeUtxoSats(): Promise<bigint> {
  if (!feeKey) return 0n;
  const u = await addressUtxos(feeKey.address, esplora).catch(() => []); // confirmed only
  return u.reduce((m, x) => (x.value > m ? x.value : m), 0n);
}

// ---------------- handlers (§9.3, idempotent; the reconcile loop re-arms failed ones) ----------------
const inFlight = new Set<string>();
function once(key: string, fn: () => Promise<void>) {
  if (inFlight.has(key)) return;
  inFlight.add(key);
  // Never err.message: viem puts the call's arguments (a share) in it.
  fn().catch((err) => log("error", key.split(":")[0]!, { planId: key.split(":")[1], msg: safeErrorMessage(err), retryInSec: RECONCILE_MS / 1000 }))
    .finally(() => inFlight.delete(key));
}

async function myEnvelope(planId: Hex, mark: PlanMark) {
  const pl = await getPlan(d, planId);
  const sealed = await planSealed(d, planId, undefined, BigInt(mark.sealedBlock));
  return openShareEnvelope({
    keys: id.seal!, envelope: hexToBytes(sealed.envelopes[mark.idx]!), planId, idx: mark.idx, commitment: pl.shareCommitments[mark.idx],
  });
}

async function onSealed(e: CasaEvent) {
  const planId = e.args.planId as Hex;
  const pl = await getPlan(d, planId);
  const idx = pl.keepers.findIndex((k) => k.toLowerCase() === id.evm.toLowerCase());
  if (idx < 0) return;
  const mark: PlanMark = (state.plans[planId] ??= { idx, sealedBlock: e.blockNumber.toString() });
  try {
    const envelope = hexToBytes((e.args.envelopes as Hex[])[idx]!);
    openShareEnvelope({ keys: id.seal!, envelope, planId, idx, commitment: pl.shareCommitments[idx] });
    mark.acked = true;
    log("info", "ACK", { planId, idx, block: e.blockNumber, txHash: e.txHash });
  } catch (err) {
    mark.acked = false;
    log("error", "ALERT", { planId, idx, msg: `envelope check failed: ${safeErrorMessage(err, 160)}; will never post a share for this plan` });
  }
  saveState();
}

async function onTriggered(planId: Hex) {
  const mark = state.plans[planId];
  if (!mark || mark.dropped || mark.posted) return;
  if (!mark.acked) return log("error", "ALERT", { planId, msg: "triggered, but this keeper's envelope never verified: not posting" });
  const t0 = Date.now();
  await waitForBlock((await blockNumber()) + 2n);
  let pl = await getPlan(d, planId);
  if (pl.state !== PlanState.TRIGGERED) return log("info", "skip-trigger", { planId, state: pl.stateName });
  if (pl.triggerKind === TriggerKind.RUNG || pl.triggerKind === TriggerKind.RUNG_APPROVED) {
    const broken = await pub.readContract({ address: pl.rung, abi: coalmineRungAbi, functionName: "isBroken", args: [pl.rungId] });
    if (!broken) return log("error", "ALERT", { planId, msg: "rung trigger but the rung is not broken" });
  }
  log("info", "triggered", { planId, kind: TriggerKind[pl.triggerKind], releaseNotBefore: pl.releaseNotBefore });
  await waitForBlock(pl.releaseNotBefore);
  pl = await getPlan(d, planId);
  if (pl.state !== PlanState.TRIGGERED) return log("info", "skip-trigger", { planId, state: pl.stateName });
  const { share } = await myEnvelope(planId, mark);
  try {
    // Retry a reverted post while the plan still needs this share: keepers race, and the path (and gas)
    // changes when another share lands first.
    for (let attempt = 1; ; attempt++) {
      try {
        const { hash, receipt } = await sendEvm(
          id, { address: d.casaPlans, abi: casaPlansAbi, functionName: "postShare", args: [planId, mark.idx, `0x${Buffer.from(share).toString("hex")}`] }, keeperWindow(d),
        );
        log("info", "postShare", { planId, idx: mark.idx, txHash: hash, block: receipt.blockNumber, attempt, latencyMs: Date.now() - t0 });
        break;
      } catch (err) {
        // Match on the revert name and the full text, but only ever log the sanitized message:
        // err.message carries the call's arguments, i.e. this keeper's share.
        const reason = revertReason(err) ?? "";
        if (/AlreadyPosted|WrongState/.test(reason) || /AlreadyPosted|WrongState/.test(String((err as Error)?.message))) {
          log("info", "postShare-done", { planId, msg: "already posted or no longer TRIGGERED" });
          break;
        }
        const now = await getPlan(d, planId);
        const mine = (now.postedBitmap >> BigInt(mark.idx)) & 1n;
        if (now.state !== PlanState.TRIGGERED || mine === 1n) { log("info", "postShare-done", { planId, state: now.stateName, msg: "no longer needed" }); break; }
        if (attempt >= 3) throw new Error(`postShare failed after ${attempt} attempts: ${safeErrorMessage(err, 200)}`);
        log("warn", "postShare-retry", { planId, attempt, msg: safeErrorMessage(err, 160) });
        await waitForBlock((await blockNumber()) + 1n);
      }
    }
  } finally {
    share.fill(0);
  }
  mark.posted = true;
  saveState();
}

async function reportExecution(planId: Hex, mark: PlanMark, txid: string) {
  const { hash } = await sendEvm(id, { address: d.casaPlans, abi: casaPlansAbi, functionName: "reportExecution", args: [planId, "bitcoin-signet", `0x${txid}`] }, keeperWindow(d));
  mark.reported = true;
  saveState();
  log("info", "reportExecution", { planId, txHash: hash });
}

async function watchConfirmation(planId: Hex, txid: string) {
  for (let i = 0; i < 90; i++) {
    const s = await txStatus(txid, esplora).catch(() => ({ confirmed: false, blockHeight: undefined }));
    if (s.confirmed) return log("info", "BtcConfirmed", { planId, txid, blockHeight: s.blockHeight });
    await sleep(30_000);
  }
}

async function onReleased(planId: Hex) {
  const mark = state.plans[planId];
  if (!mark || mark.dropped) return;
  // Broadcast already done (maybe by a previous run) but the report failed: just retry the report.
  if (isTxid(mark.executed)) {
    if (!mark.reported) await reportExecution(planId, mark, mark.executed);
    return;
  }
  if (mark.executed) return;
  const pl = await getPlan(d, planId);
  const [sealed, posted] = await Promise.all([planSealed(d, planId, undefined, BigInt(mark.sealedBlock)), postedShares(d, planId, BigInt(mark.sealedBlock))]);
  const bundle = await rebuildBundle({ planId, bundleCiphertext: sealed.bundleCiphertext, posted, commitments: pl.shareCommitments, threshold: pl.threshold });
  log("info", "bundle-open", { planId, pairs: bundle.btc.prevouts.length, harbor: bundle.btc.harbor });

  const delay = executorDelaySec(mark.idx, [...posted.keys()], backoffSec);
  if (delay > 0) {
    log("info", "executor-wait", { planId, delaySec: delay });
    await sleep(delay * 1000);
  }
  const outpoints = bundleOutpoints(bundle);
  const rate = await recommendedFeeRate(esplora, feeFloor, evacMultiplier);
  let fin: ReturnType<typeof finalizeEvacuation> = null;
  const outcome = await executeEvacuation({
    userOutpoints: outpoints,
    checkSourceSpends: () => checkSourceSpends(outpoints, bundle.btc.outputs, esplora),
    feeUtxos: async () =>
      !feeKey ? [] : (await addressUtxos(feeKey.address, esplora)) // confirmed only
        .filter((u) => u.value >= minFeeUtxo)
        .sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0)),
    finalize: (unspent, feeUtxo) => (fin = finalizeEvacuation({
      bundle, outputsCommitment: pl.outputsCommitment, unspent, feeUtxo, feeKey: feeKey!.key, changeAddress: feeKey!.address,
      feeRateSatVb: rate, harbor: bundle.btc.harbor,
    })),
    broadcast: (txHex) => broadcast(txHex, esplora),
    classifyMissingInputs: (user, fee) => classifyMissingInputs(user, fee, esplora),
    onAlert: (txid) => {
      mark.alert = txid;
      saveState();
      log("error", "ALERT", { planId, msg: "source spent elsewhere: a spend of the plan's source doesn't pay the committed outputs", txid, link: `https://mempool.space/signet/tx/${txid}` });
    },
  });

  switch (outcome.kind) {
    case "already-moved":
      mark.executed = "already-moved";
      saveState();
      return log("info", "already-moved", { planId, by: outcome.txids });
    case "spent-elsewhere":
      mark.executed = `spent-elsewhere:${outcome.txid}`;
      saveState();
      return log("error", "ALERT", { planId, msg: "source spent elsewhere; nothing left to evacuate", txid: outcome.txid });
    case "no-fee-utxo":
      return log("warn", feeKey ? "no-fee-utxo" : "no-fee-wallet", { planId, address: feeKey?.address, minSats: minFeeUtxo });
    case "retry-later":
      throw new Error(`evacuation not broadcast yet: ${outcome.reason}`);
    case "broadcast": {
      const f = fin as ReturnType<typeof finalizeEvacuation>;
      log("info", "BtcBroadcast", {
        planId, txid: outcome.txid, pairs: f?.pairs, feeSats: f?.feeSats, feeRate: f?.feeRate.toFixed(2), link: `https://mempool.space/signet/tx/${outcome.txid}`,
      });
      mark.executed = outcome.txid;
      mark.reported = false;
      saveState();
      await reportExecution(planId, mark, outcome.txid);
      await watchConfirmation(planId, outcome.txid);
      return;
    }
  }
}

function dispatch(e: CasaEvent) {
  const planId = e.args.planId as Hex | undefined;
  switch (e.name) {
    case "PlanSealed": return onSealed(e);
    case "PlanTriggered": if (planId && state.plans[planId]) once(`trigger:${planId}`, () => onTriggered(planId)); return;
    case "PlanReleased": if (planId && state.plans[planId]) once(`release:${planId}`, () => onReleased(planId)); return;
    case "PlanCancelled":
    case "LeakProven":
      if (planId && state.plans[planId]) { state.plans[planId]!.dropped = true; saveState(); log("info", "drop", { planId, reason: e.name }); }
      return;
  }
}

// ---------------- loops ----------------
async function poll() {
  const head = await pub.getBlockNumber();
  const from = BigInt(state.lastProcessedBlock) + 1n;
  if (from > head) return;
  const logs = await getLogsChunked({ address: d.casaPlans, fromBlock: from, toBlock: head });
  for (const l of logs) {
    const e = decodeCasaLog(l);
    if (e) await dispatch(e);
  }
  state.lastProcessedBlock = head.toString();
  saveState();
}

/**
 * Liveness: handlers give up on an error, so every RECONCILE_MS this re-arms what is still owed
 * (TRIGGERED and not posted, RELEASED and not executed or not reported) and drops what ended.
 */
let reconciling = false;
async function reconcile() {
  if (reconciling) return;
  reconciling = true;
  try {
    for (const [planId, mark] of Object.entries(state.plans)) {
      if (mark.dropped) continue;
      const p = planId as Hex;
      let stateName: string;
      try {
        stateName = (await getPlan(d, p)).stateName;
      } catch (err) {
        log("warn", "reconcile", { planId, msg: safeErrorMessage(err, 160) });
        continue;
      }
      switch (reconcileAction(mark, stateName)) {
        case "trigger": once(`trigger:${planId}`, () => onTriggered(p)); break;
        case "release": once(`release:${planId}`, () => onReleased(p)); break;
        case "drop":
          mark.dropped = true;
          saveState();
          log("info", "drop", { planId, reason: stateName });
          break;
      }
    }
  } finally {
    reconciling = false;
  }
}

async function health() {
  const w = await windowStatus(id).catch(() => null);
  return {
    keeper: name, evm: id.evm, windowBlocksLeft: w?.remainingBlocks ?? 0n, windowTxsLeft: w?.remainingTxs ?? 0n,
    lastBlock: state.lastProcessedBlock, assignedPlans: Object.entries(state.plans).filter(([, m]) => !m.dropped).map(([p, m]) => ({ planId: p, ...m })),
    feeUtxoSats: await feeUtxoSats(),
  };
}

if (process.argv[2] === "status") {
  console.log(JSON.stringify(await health(), (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  process.exit(0);
}

try {
  await startupChecks();
} catch (err) {
  log("error", "startup-failed", { msg: safeErrorMessage(err) });
  process.exit(1);
}
// Restart: resume 50 blocks back for re-orgs; handlers are idempotent (§9.5).
state.lastProcessedBlock = (BigInt(state.lastProcessedBlock) - 50n > BigInt(d.deployedAtBlock) ? BigInt(state.lastProcessedBlock) - 50n : BigInt(d.deployedAtBlock) - 1n).toString();
// Re-arm plans already triggered or released before this start (the reconcile loop retries any
// plan whose state can't be read right now).
await reconcile().catch((err) => log("warn", "reconcile", { msg: safeErrorMessage(err, 160) }));

createServer(async (req, res) => {
  if (req.url !== "/health") { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(await health(), (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}).listen(healthPort, "127.0.0.1", () => log("info", "health", { url: `http://127.0.0.1:${healthPort}/health` }));

let pollFailures = 0;
const loop = async () => {
  try {
    await poll();
    pollFailures = 0;
    setTimeout(loop, 5000);
  } catch (err) {
    const retryMs = jitteredBackoffMs(pollFailures++, 1000, 30_000);
    log("warn", "poll", { msg: safeErrorMessage(err, 200), retryMs });
    setTimeout(loop, retryMs);
  }
};
loop();
setInterval(() => {
  reconcile().catch((err) => log("warn", "reconcile", { msg: safeErrorMessage(err, 160) }));
}, RECONCILE_MS);
setInterval(() => {
  ensureWindow(id, keeperWindow(d)).then((w) => w.opened && log("info", "window", { opened: true, txHash: w.txHash })).catch((err) => log("warn", "window", { msg: safeErrorMessage(err, 200) }));
}, 60_000);
