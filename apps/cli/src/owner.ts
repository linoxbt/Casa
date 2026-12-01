// The owner's operations as data-returning functions, shared by the `casa` CLI and `casa serve`.
// Keys never leave this process; nothing here returns a secret.
import { readdirSync } from "node:fs";
import { formatEther, parseEther, stringToHex, type Hex } from "viem";
import {
  PlanState,
  Policy,
  TRIGGER,
  casaKeepersAbi,
  casaPlansAbi,
  coalmineRegistryAbi,
  coalmineRungAbi,
  triggerMask,
  type TriggerName,
} from "@casa/core";
import {
  addressUtxos,
  broadcast,
  buildRevocation,
  checkHarbor,
  createBtcKey,
  inputsUnspent,
  loadBtcKey,
  recommendedFeeRate,
  scanAddress,
  scriptToAddress,
  fromHex,
  type ExposureReport,
} from "@casa/btc";
import {
  balanceUqor,
  cosmosOf,
  describeIdentity,
  ensurePqcRegistered,
  evmOf,
  explorerTx,
  fmtQor,
  getPlan,
  loadConfig,
  loadDeploymentsFile,
  loadOrCreateIdentity,
  ownerWindow,
  postedShares,
  pqSign,
  pqcRegistration,
  publicClient,
  readCard,
  sendEvm,
  verifyKeeperCard,
  windowStatus,
} from "@casa/qore";
import { buildPlan, type KeeperTarget } from "./build.js";
import { listPlanRecords, loadPlanRecord, savePlan } from "./plans-store.js";

export class OwnerError extends Error {
  constructor(public code: string, message: string, public detail?: unknown) {
    super(message);
  }
}

const cfg = loadConfig();
export const esplora = { base: process.env.ESPLORA_URL ?? "https://mempool.space/signet/api", fallback: process.env.ESPLORA_FALLBACK_URL || undefined };
export const mempoolTx = (txid: string) => `https://mempool.space/signet/tx/${txid}`;
export const explorerAddr = (a: string) => `${cfg.explorer}/address/${a}`;
export const owner = () => loadOrCreateIdentity("owner", "main");
export const deployments = () => loadDeploymentsFile();

export function parseDuration(s: string): bigint {
  const m = /^(\d+)(s|m|h|d)?$/.exec(s);
  if (!m) throw new OwnerError("BAD_REQUEST", `bad duration ${s} (e.g. 600s, 10m, 7d)`);
  return BigInt(m[1]!) * ({ s: 1n, m: 60n, h: 3600n, d: 86400n } as const)[(m[2] ?? "s") as "s"];
}

export const POLICIES: Record<string, Policy> = {
  monitor: Policy.MONITOR, MONITOR: Policy.MONITOR,
  approval: Policy.REQUIRE_APPROVAL, REQUIRE_APPROVAL: Policy.REQUIRE_APPROVAL,
  preauth: Policy.PRE_AUTHORIZED, PRE_AUTHORIZED: Policy.PRE_AUTHORIZED,
};

// ---------------- identity ----------------

export async function identity() {
  const id = await owner();
  const [bal, pq, win] = await Promise.all([balanceUqor(id.cosmos).catch(() => 0n), pqcRegistration(id).catch(() => null), windowStatus(id).catch(() => null)]);
  const src = (() => { try { return loadBtcKey("owner-source").address; } catch { return null; } })();
  const harbor = (() => { try { return loadBtcKey("owner-harbor").address; } catch { return null; } })();
  return { ...describeIdentity(id), balance: fmtQor(bal), pqc: pq, window: win, signetSource: src, signetHarbor: harbor };
}

export async function register() {
  const res = await ensurePqcRegistered(await owner());
  return res ? { txHash: res.txHash, link: explorerTx(res.txHash) } : { alreadyRegistered: true };
}

// ---------------- Bitcoin side ----------------

export async function exposure(address?: string): Promise<ExposureReport> {
  return scanAddress(address ?? loadBtcKey("owner-source").address, esplora);
}

export async function harborCheck(address?: string) {
  const harbor = address ?? loadBtcKey("owner-harbor").address;
  return { harbor, ...(await checkHarbor(harbor, [loadBtcKey("owner-source").address], esplora)) };
}

// ---------------- keepers ----------------

export function cardNames(): string[] {
  return readdirSync(cfg.cardsDir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
}

export async function keepers() {
  const d = deployments();
  const pub = publicClient();
  const all = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "allKeepers" });
  const names = cardNames();
  return Promise.all(all.map(async (evm) => {
    const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [evm] });
    const cosmos = cosmosOf(evm);
    const name = names.find((n) => { try { return readCard(n).address === cosmos; } catch { return false; } }) ?? null;
    let cardValid = false;
    if (name) {
      try { await verifyKeeperCard(readCard(name), { address: cosmos, expectedKemKeyHash: info.kemKeyHash }); cardValid = true; } catch {}
    }
    return {
      name, address: evm, cosmos, bond: formatEther(info.bond), active: info.active && info.exitRequestedAt === 0n,
      slashed: !info.active && info.bond === 0n && info.registeredAt !== 0n, kemMatches: cardValid, cardValid, link: explorerAddr(evm),
    };
  }));
}

async function resolveKeepers(names: string[]): Promise<{ name: string; target: KeeperTarget }[]> {
  const d = deployments();
  const pub = publicClient();
  const res = [];
  for (const name of names) {
    let card;
    try { card = readCard(name); } catch { throw new OwnerError("KEEPER_CARD_INVALID", `no recipient card for keeper ${name}`); }
    const evm = evmOf(card.address);
    const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [evm] });
    const active = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "isActive", args: [evm] });
    if (!active) throw new OwnerError("BAD_REQUEST", `keeper ${name} (${evm}) is not active`);
    try {
      const { recipient } = await verifyKeeperCard(card, { address: card.address, expectedKemKeyHash: info.kemKeyHash });
      res.push({ name, target: { evm, recipient } });
    } catch (err) {
      throw new OwnerError(/KEM/.test((err as Error).message) ? "KEM_MISMATCH" : "KEEPER_CARD_INVALID", `keeper ${name}: ${(err as Error).message}`);
    }
  }
  return res;
}

// ---------------- plans ----------------

export interface CreatePlanOptions {
  keepers: string[];
  threshold: number;
  policy: string;
  triggers: string[];
  heartbeatSeconds?: number;
  heartbeat?: string;
  rungId?: string;
  feeQor: string;
  demo?: boolean;
}

export async function createPlan(o: CreatePlanOptions, log: (m: string) => void = () => {}) {
  const d = deployments();
  const id = await owner();
  const src = loadBtcKey("owner-source");
  const harbor = loadBtcKey("owner-harbor");
  const policy = POLICIES[o.policy];
  if (policy === undefined) throw new OwnerError("BAD_REQUEST", "policy must be MONITOR, REQUIRE_APPROVAL or PRE_AUTHORIZED");
  const triggerNames = o.triggers.map((t) => t.trim().toUpperCase()) as TriggerName[];
  for (const t of triggerNames) if (!(t in TRIGGER)) throw new OwnerError("BAD_REQUEST", `unknown trigger ${t}`);
  const triggers = triggerMask(triggerNames);
  const fee = parseEther(o.feeQor);
  if (fee < parseEther("0.5") * BigInt(o.threshold)) throw new OwnerError("BAD_REQUEST", `fee must be at least ${0.5 * o.threshold} QOR (0.5 × threshold)`);
  const heartbeatPeriod = o.heartbeatSeconds !== undefined ? BigInt(o.heartbeatSeconds) : parseDuration(o.heartbeat ?? "7d");
  const rungId = triggers & TRIGGER.RUNG ? BigInt(o.rungId ?? "1") : 0n;

  const h = await checkHarbor(harbor.address, [src.address], esplora);
  if (!h.ok) throw new OwnerError("HARBOR_USED", `harbor refused: ${h.reasons.join("; ")}`, h.reasons);
  const scan = await scanAddress(src.address, esplora);
  const utxos = scan.utxos.filter((u) => u.value >= 294n);
  if (utxos.length === 0) throw new OwnerError("NO_UTXOS", `no spendable UTXOs at ${src.address}; fund it from a signet faucet`);
  if (rungId) {
    const rungAddr = await publicClient().readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [rungId] });
    if (/^0x0+$/.test(rungAddr)) throw new OwnerError("BAD_REQUEST", `rung ${rungId} doesn't exist`);
  }

  const ks = await resolveKeepers(o.keepers);
  const plan = await buildPlan({
    owner: id.evm, utxos, srcKey: src.key, harbor: harbor.address, keepers: ks.map((k) => k.target),
    threshold: o.threshold, policy, triggers, heartbeatPeriod, rungId,
  });
  log(`planId ${plan.planId}`);
  log(`  ${utxos.length} UTXO(s), ${utxos.reduce((s, u) => s + u.value, 0n)} sats → ${harbor.address}`);
  log(`  bundle ${plan.sizes.bundleBytes} B, envelopes ${plan.sizes.envelopeBytes.join("/")} B, outputsCommitment ${plan.params.outputsCommitment}`);
  const { hash } = await sendEvm(
    id,
    { address: d.casaPlans, abi: casaPlansAbi, functionName: "createPlan", args: [plan.params as never, plan.bundleCiphertext, plan.envelopes], value: fee },
    ownerWindow(d, fee),
  );
  savePlan({
    planId: plan.planId, salt: plan.salt, txHash: hash, createdAt: new Date().toISOString(), source: src.address, harbor: harbor.address,
    outpoints: utxos.map((u) => ({ txid: u.txid, vout: u.vout, value: u.value.toString() })), keepers: ks.map((k) => ({ name: k.name, evm: k.target.evm })),
    threshold: o.threshold, policy: Policy[policy]!, triggers: triggerNames, rungId: rungId.toString(), demo: !!o.demo,
  });
  log(`  createPlan ${explorerTx(hash)}`);
  return {
    planId: plan.planId, txHash: hash, bundleBytes: plan.sizes.bundleBytes, envelopeBytes: plan.sizes.envelopeBytes,
    outputsCommitment: plan.params.outputsCommitment, explorer: explorerTx(hash),
  };
}

async function keeperHealth(): Promise<Map<string, any>> {
  const m = new Map<string, any>();
  await Promise.all(cardNames().map(async (n) => {
    const port = 9100 + Number(n.replace(/\D/g, ""));
    const h = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) }).then((r) => r.json()).catch(() => null);
    if (h?.evm) m.set(String(h.evm).toLowerCase(), h);
  }));
  return m;
}

export async function planView(planId: Hex) {
  const d = deployments();
  const pl = await getPlan(d, planId);
  if (pl.state === PlanState.NONE) throw new OwnerError("BAD_REQUEST", "unknown plan");
  const rec = loadPlanRecord(planId);
  const posted = await postedShares(d, planId, BigInt(d.deployedAtBlock));
  const health = await keeperHealth();
  const names = Object.fromEntries((rec?.keepers ?? []).map((k) => [k.evm.toLowerCase(), k.name]));
  const pub = publicClient();
  const keeperRows = await Promise.all(pl.keepers.map(async (k, i) => {
    const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [k] });
    const mark = health.get(k.toLowerCase())?.assignedPlans?.find((p: any) => p.planId === planId);
    return {
      idx: i, name: names[k.toLowerCase()] ?? null, address: k, acked: mark ? !!mark.acked : null, posted: posted.has(i),
      leaked: ((pl.leakedBitmap >> BigInt(i)) & 1n) === 1n, bond: formatEther(info.bond), active: info.active, link: explorerAddr(k),
    };
  }));
  let execution: { txid: string | null; confirmations: number; link?: string } = { txid: null, confirmations: 0 };
  for (const h of health.values()) {
    const mark = h.assignedPlans?.find((p: any) => p.planId === planId);
    if (mark?.executed && mark.executed !== "already-moved") execution = { txid: mark.executed, confirmations: 0, link: mempoolTx(mark.executed) };
  }
  if (execution.txid) {
    const s = await fetch(`${esplora.base}/tx/${execution.txid}/status`).then((r) => r.json()).catch(() => null);
    const tip = await fetch(`${esplora.base}/blocks/tip/height`).then((r) => r.text()).catch(() => null);
    if (s?.confirmed && tip) execution.confirmations = Number(tip) - s.block_height + 1;
  }
  return {
    planId, owner: pl.owner, state: pl.stateName, policy: pl.policyName, triggers: pl.triggers, threshold: pl.threshold, n: pl.n,
    keepers: keeperRows, sharesPosted: pl.sharesPosted, releaseNotBefore: pl.releaseNotBefore.toString(), triggerKind: pl.triggerKind,
    lastHeartbeat: Number(pl.lastHeartbeat), heartbeatPeriod: Number(pl.heartbeatPeriod), nonce: pl.nonce.toString(),
    feePool: formatEther(pl.feesHeld), feePerShare: formatEther(pl.feePerShare), rung: pl.rung, rungId: pl.rungId.toString(),
    outputs: rec ? rec.outpoints.map((o) => ({ value: o.value, address: rec.harbor })) : [], harbor: rec?.harbor ?? null,
    source: rec?.source ?? null, outputsCommitment: pl.outputsCommitment, bundleHash: pl.bundleHash, execution, demo: rec?.demo ?? false,
    link: rec ? explorerTx(rec.txHash) : null,
  };
}

export function plans() {
  return listPlanRecords().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map((p) => ({ planId: p.planId, createdAt: p.createdAt, policy: p.policy, triggers: p.triggers, demo: p.demo }));
}

// ---------------- owner actions (ML-DSA-87) ----------------

export const ACTIONS = { heartbeat: "HEARTBEAT", panic: "PANIC", approve: "APPROVE", cancel: "CANCEL" } as const;
export type ActionName = keyof typeof ACTIONS;

export async function actionMessage(action: ActionName, planId: Hex): Promise<Hex> {
  const d = deployments();
  return (await publicClient().readContract({
    address: d.casaPlans, abi: casaPlansAbi, functionName: "ownerMessageFor", args: [stringToHex(ACTIONS[action]), planId],
  })) as Hex;
}

/** Soft-cancel warning (spec v1.2 §2): how many keepers could still collude after a cancel. */
export async function cancelWarning(planId: Hex): Promise<string> {
  const pl = await getPlan(deployments(), planId);
  return `Cancelling stops honest keepers, but the pre-signed transaction stays valid. ${pl.threshold - pl.sharesPosted} colluding keeper(s) could still send these coins to the harbor. To invalidate it, revoke (spend the source UTXOs).`;
}

export async function ownerAction(action: ActionName, planId: Hex) {
  const d = deployments();
  const id = await owner();
  const pl = await getPlan(d, planId);
  if (pl.owner.toLowerCase() !== id.evm.toLowerCase()) throw new OwnerError("BAD_REQUEST", "this plan belongs to another owner");
  const messageHex = await actionMessage(action, planId);
  const sig = pqSign(id, messageHex);
  try {
    const { hash } = await sendEvm(id, { address: d.casaPlans, abi: casaPlansAbi, functionName: action, args: [planId, sig] }, ownerWindow(d));
    return { txHash: hash, messageHex, signatureBytes: (sig.length - 2) / 2, link: explorerTx(hash) };
  } catch (err) {
    throw new OwnerError("CONTRACT_REVERT", (err as { shortMessage?: string }).shortMessage ?? (err as Error).message);
  }
}

export async function revoke(planId: Hex, to?: string) {
  const rec = loadPlanRecord(planId);
  if (!rec) throw new OwnerError("BAD_REQUEST", `no local record for ${planId}; revoke needs the plan's source outpoints`);
  const src = loadBtcKey("owner-source");
  const current = await addressUtxos(src.address, esplora);
  const live = current.filter((u) => rec.outpoints.some((o) => o.txid === u.txid && o.vout === u.vout));
  if (live.length === 0 || !(await inputsUnspent(live, esplora))) return { revoked: false, reason: "the plan's source UTXOs are already spent" };
  const dest = to ?? createBtcKey(`owner-revoked-${planId.slice(2, 10)}-${Date.now() % 100000}`).address;
  const rev = buildRevocation({ utxos: live, srcKey: src.key, to: dest, feeRateSatVb: await recommendedFeeRate(esplora) });
  const txid = await broadcast(rev.txHex, esplora);
  return { revoked: true, txid, sats: rev.value.toString(), to: dest, link: mempoolTx(txid) };
}

// ---------------- Coalmine ----------------

export async function coalmine() {
  const d = deployments();
  const pub = publicClient();
  const count = (await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungCount" })) as bigint;
  const rungs = [];
  for (let i = 1n; i <= count; i++) {
    const addr = (await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [i] })) as Hex;
    const read = (fn: string) => pub.readContract({ address: addr, abi: coalmineRungAbi, functionName: fn as never }) as Promise<any>;
    const [state, bits, category, px, py, solver, bounty, brokenAt, p, n] = await Promise.all(["state", "bits", "category", "px", "py", "solver", "bounty", "brokenAt", "p", "n"].map(read));
    rungs.push({
      rungId: i.toString(), address: addr, state: ["DEPLOYED", "ACTIVE", "BROKEN"][Number(state)], bits: Number(bits),
      category: ["CLASSICAL_BENCHMARK", "QUANTUM_HARDWARE_CLAIM", "REPRODUCED_QUANTUM_RESULT", "CONFIRMED_VULNERABILITY", "ALGORITHM_ADVISORY"][Number(category)],
      target: Number(state) > 0 ? { x: px.toString(), y: py.toString() } : null, p: p.toString(), n: n.toString(),
      solver: /^0x0+$/.test(solver) ? null : solver, bounty: formatEther(bounty), brokenAt: Number(brokenAt) || null, link: explorerAddr(addr),
      backup: addr.toLowerCase() === d.coalmineRungBackup.toLowerCase(),
    });
  }
  return { registry: d.coalmineRegistry, rungs };
}

export { PlanState };
void scriptToAddress; void fromHex;
