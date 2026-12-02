#!/usr/bin/env tsx
// casa-keeper (spec §9). One process per keeper:  KEEPER_NAME=k1 pnpm --filter @casa/keeper start
//   casa-keeper            run the daemon
//   casa-keeper status     print the health snapshot once
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, hexToBytes, type Hex } from "viem";
import { PlanState, TriggerKind, casaKeepersAbi, casaPlansAbi, coalmineRungAbi } from "@casa/core";
import {
  AlreadyMovedError,
  MempoolConflictError,
  addressUtxos,
  broadcast,
  inputsUnspent,
  loadBtcKey,
  recommendedFeeRate,
  txStatus,
} from "@casa/btc";
import {
  decodeCasaLog,
  ensureWindow,
  getLogsChunked,
  getPlan,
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
  sendEvm,
  verifyKeeperCard,
  windowStatus,
  type CasaEvent,
} from "@casa/qore";
import { bundleOutpoints, executorDelaySec, finalizeEvacuation, rebuildBundle } from "./logic.js";

const name = process.env.KEEPER_NAME ?? "k1";
const healthPort = Number(process.env.KEEPER_HEALTH_PORT ?? 9100 + Number(name.replace(/\D/g, "") || 0));
const backoffSec = Number(process.env.KEEPER_EXECUTOR_BACKOFF_SEC ?? 30);
const minFeeUtxo = BigInt(process.env.BTC_MIN_FEE_UTXO_SATS ?? 20_000);
const esplora = { base: process.env.ESPLORA_URL ?? "https://mempool.space/signet/api", fallback: process.env.ESPLORA_FALLBACK_URL || undefined };
const statePath = join(repoRoot(), "state", `keeper-${name}.json`);

const d = loadDeploymentsFile();
const pub = publicClient();
const id = await loadIdentity("keeper", name);
const feeKey = (() => { try { return loadBtcKey(`${name}-fee`); } catch { return null; } })();

// ---------------- logging (JSON lines; never secrets) ----------------
function log(level: "info" | "warn" | "error", action: string, fields: Record<string, unknown> = {}) {
  const line = { ts: new Date().toISOString(), level, keeper: name, action, ...fields };
  console.log(JSON.stringify(line, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

// ---------------- state (only progress markers and public acks) ----------------
interface PlanMark { idx: number; sealedBlock: string; acked?: boolean; posted?: boolean; executed?: string; dropped?: boolean }
interface State { lastProcessedBlock: string; plans: Record<string, PlanMark> }
function loadState(): State {
  if (existsSync(statePath)) return JSON.parse(readFileSync(statePath, "utf8"));
  return { lastProcessedBlock: String(d.deployedAtBlock - 1), plans: {} };
}
const state = loadState();
function saveState() {
  mkdirSync(join(repoRoot(), "state"), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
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
  const u = await addressUtxos(feeKey.address, esplora).catch(() => []);
  return u.reduce((m, x) => (x.value > m ? x.value : m), 0n);
}

// ---------------- handlers (§9.3, idempotent) ----------------
const inFlight = new Set<string>();
function once(key: string, fn: () => Promise<void>) {
  if (inFlight.has(key)) return;
  inFlight.add(key);
  fn().catch((err) => log("error", key.split(":")[0]!, { planId: key.split(":")[1], msg: String((err as Error).message ?? err).slice(0, 300) }))
    .finally(() => inFlight.delete(key));
}

async function waitForBlock(n: bigint) {
  while ((await pub.getBlockNumber()) < n) await new Promise((r) => setTimeout(r, 1000));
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
    log("error", "ALERT", { planId, idx, msg: `envelope check failed: ${(err as Error).message}; will never post a share for this plan` });
  }
  saveState();
}

async function onTriggered(planId: Hex) {
  const mark = state.plans[planId];
  if (!mark || mark.dropped || mark.posted) return;
  if (!mark.acked) return log("error", "ALERT", { planId, msg: "triggered, but this keeper's envelope never verified: not posting" });
  const t0 = Date.now();
  await waitForBlock((await pub.getBlockNumber()) + 2n);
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
        const msg = String((err as Error).message);
        if (/AlreadyPosted|WrongState/.test(msg)) { log("info", "postShare-done", { planId, msg: "already posted or no longer TRIGGERED" }); break; }
        const now = await getPlan(d, planId);
        const mine = (now.postedBitmap >> BigInt(mark.idx)) & 1n;
        if (now.state !== PlanState.TRIGGERED || mine === 1n) { log("info", "postShare-done", { planId, state: now.stateName, msg: "no longer needed" }); break; }
        if (attempt >= 3) throw err;
        log("warn", "postShare-retry", { planId, attempt, msg: msg.slice(0, 160) });
        await waitForBlock((await pub.getBlockNumber()) + 1n);
      }
    }
  } finally {
    share.fill(0);
  }
  mark.posted = true;
  saveState();
}

async function onReleased(planId: Hex) {
  const mark = state.plans[planId];
  if (!mark || mark.dropped || mark.executed) return;
  const pl = await getPlan(d, planId);
  const [sealed, posted] = await Promise.all([planSealed(d, planId, undefined, BigInt(mark.sealedBlock)), postedShares(d, planId, BigInt(mark.sealedBlock))]);
  const bundle = await rebuildBundle({ planId, bundleCiphertext: sealed.bundleCiphertext, posted, commitments: pl.shareCommitments, threshold: pl.threshold });
  log("info", "bundle-open", { planId, pairs: bundle.btc.prevouts.length, harbor: bundle.btc.harbor });

  const delay = executorDelaySec(mark.idx, [...posted.keys()], backoffSec);
  if (delay > 0) {
    log("info", "executor-wait", { planId, delaySec: delay });
    await new Promise((r) => setTimeout(r, delay * 1000));
  }
  const outpoints = bundleOutpoints(bundle);
  const unspent = await Promise.all(outpoints.map((o) => inputsUnspent([o], esplora)));
  if (!unspent.some(Boolean)) {
    mark.executed = "already-moved";
    saveState();
    return log("info", "already-moved", { planId });
  }
  if (!feeKey) return log("warn", "no-fee-wallet", { planId });
  const feeUtxos = (await addressUtxos(feeKey.address, esplora)).filter((u) => u.value >= minFeeUtxo).sort((a, b) => (b.value > a.value ? 1 : -1));
  if (!feeUtxos.length) return log("warn", "no-fee-utxo", { planId, address: feeKey.address });
  const rate = await recommendedFeeRate(esplora, Number(process.env.BTC_FEE_FLOOR_SAT_VB ?? 2), Number(process.env.BTC_EVAC_MULTIPLIER ?? 2));
  const fin = finalizeEvacuation({
    bundle, outputsCommitment: pl.outputsCommitment, unspent, feeUtxo: feeUtxos[0]!, feeKey: feeKey.key, changeAddress: feeKey.address, feeRateSatVb: rate,
  })!;
  let txid: string;
  try {
    txid = await broadcast(fin.txHex, esplora);
  } catch (err) {
    if (err instanceof AlreadyMovedError) { mark.executed = "already-moved"; saveState(); return log("info", "already-moved", { planId }); }
    if (err instanceof MempoolConflictError) return log("warn", "mempool-conflict", { planId, msg: err.message });
    throw err;
  }
  log("info", "BtcBroadcast", { planId, txid, pairs: fin.pairs, feeSats: fin.feeSats, feeRate: fin.feeRate.toFixed(2), link: `https://mempool.space/signet/tx/${txid}` });
  mark.executed = txid;
  saveState();
  const { hash } = await sendEvm(id, { address: d.casaPlans, abi: casaPlansAbi, functionName: "reportExecution", args: [planId, "bitcoin-signet", `0x${txid}`] }, keeperWindow(d));
  log("info", "reportExecution", { planId, txHash: hash });
  for (let i = 0; i < 90; i++) {
    const s = await txStatus(txid, esplora).catch(() => ({ confirmed: false, blockHeight: undefined }));
    if (s.confirmed) return log("info", "BtcConfirmed", { planId, txid, blockHeight: s.blockHeight });
    await new Promise((r) => setTimeout(r, 30_000));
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
  log("error", "startup-failed", { msg: (err as Error).message });
  process.exit(1);
}
// Restart: resume 50 blocks back for re-orgs; handlers are idempotent (§9.5).
state.lastProcessedBlock = (BigInt(state.lastProcessedBlock) - 50n > BigInt(d.deployedAtBlock) ? BigInt(state.lastProcessedBlock) - 50n : BigInt(d.deployedAtBlock) - 1n).toString();
// Re-arm plans already triggered or released before this start.
for (const [planId, mark] of Object.entries(state.plans)) {
  if (mark.dropped) continue;
  const pl = await getPlan(d, planId as Hex);
  if (pl.state === PlanState.TRIGGERED && !mark.posted) once(`trigger:${planId}`, () => onTriggered(planId as Hex));
  if (pl.state === PlanState.RELEASED && !mark.executed) once(`release:${planId}`, () => onReleased(planId as Hex));
}

createServer(async (req, res) => {
  if (req.url !== "/health") { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(await health(), (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}).listen(healthPort, "127.0.0.1", () => log("info", "health", { url: `http://127.0.0.1:${healthPort}/health` }));

let backoff = 1000;
const loop = async () => {
  try {
    await poll();
    backoff = 1000;
    setTimeout(loop, 5000);
  } catch (err) {
    log("warn", "poll", { msg: String((err as Error).message).slice(0, 200), retryMs: backoff });
    setTimeout(loop, backoff);
    backoff = Math.min(30_000, backoff * 2);
  }
};
loop();
setInterval(() => {
  ensureWindow(id, keeperWindow(d)).then((w) => w.opened && log("info", "window", { opened: true, txHash: w.txHash })).catch((err) => log("warn", "window", { msg: String((err as Error).message).slice(0, 200) }));
}, 60_000);
