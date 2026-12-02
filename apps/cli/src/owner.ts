// The owner's operations as data-returning functions, shared by the `casa` CLI and `casa serve`.
// Keys never leave this process; nothing here returns a secret.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
} from "@casa/core";
import {
  AlreadyMovedError,
  MempoolConflictError,
  addressToScript,
  broadcast,
  buildRevocation,
  checkHarbor,
  createBtcKey,
  loadBtcKey,
  p2wpkhScript,
  recommendedFeeRate,
  scanAddress,
  toHex as bytesHex,
  type ExposureReport,
  type Utxo,
} from "@casa/btc";
import {
  ML_DSA_87_SIGNATURE_BYTES,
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
  pqSign,
  pqcRegistration,
  publicClient,
  readCard,
  sendEvm,
  verifyKeeperCard,
  windowStatus,
} from "@casa/qore";
import { buildPlan, type KeeperTarget } from "./build.js";
import { ACTIONS, assertSameMessage, assertTestnet, buildOwnerMessage, executionReportsFrom, planCreationBlock, planEvents, postedFrom, releasedBundle, type ActionName } from "./chain.js";
import { AppError, toAppError } from "./errors.js";
import { btcStatus, esplora, fetchJson, mempoolTx } from "./net.js";
import { listPlanRecords, loadPlanRecord, savePlan, updatePlan, withCreateLock, type PlanRecord } from "./plans-store.js";
import { KEEPER_NAME_RE, parseDuration, validatePlanRequest, type ValidPlanRequest } from "./validate.js";

/** Kept for callers of the old name: every owner error is an App. D AppError. */
export const OwnerError = AppError;
export { ACTIONS, AppError, esplora, mempoolTx, parseDuration };
export type { ActionName };

const cfg = loadConfig();
export const explorerAddr = (a: string) => `${cfg.explorer}/address/${a}`;
export const owner = () => loadOrCreateIdentity("owner", "main");
export const deployments = () => {
  const d = loadDeploymentsFile();
  assertTestnet(d);
  return d;
};

const notFound = (what: string) => new AppError("BAD_REQUEST", what, undefined, 404);

function signetAddress(a: string, field: string): string {
  try {
    addressToScript(a);
    return a;
  } catch {
    throw new AppError("BAD_REQUEST", `${field} must be a valid signet address`, { field });
  }
}

// ---------------- identity ----------------

export async function identity() {
  const id = await owner();
  const [bal, pq, win] = await Promise.all([balanceUqor(id.cosmos).catch(() => 0n), pqcRegistration(id).catch(() => null), windowStatus(id).catch(() => null)]);
  const src = (() => { try { return loadBtcKey("owner-source").address; } catch { return null; } })();
  const harbor = (() => { try { return loadBtcKey(currentHarborLabel()).address; } catch { return null; } })();
  return { ...describeIdentity(id), balance: fmtQor(bal), pqc: pq, window: win, signetSource: src, signetHarbor: harbor, params: await chainParams() };
}

/** Protocol parameters as deployed (QOR strings), so the UI never hard-codes them. */
export async function chainParams() {
  const d = deployments();
  const pub = publicClient();
  const [minBond, minFeePerShare] = await Promise.all([
    pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "minBond" }) as Promise<bigint>,
    pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "minFeePerShare" }) as Promise<bigint>,
  ]);
  return { minBondQor: formatEther(minBond), minFeePerShareQor: formatEther(minFeePerShare) };
}

export async function register() {
  const res = await ensurePqcRegistered(await owner());
  return res ? { txHash: res.txHash, link: explorerTx(res.txHash) } : { alreadyRegistered: true };
}

// ---------------- Bitcoin side ----------------

export async function exposure(address?: string): Promise<ExposureReport> {
  return scanAddress(address ? signetAddress(address, "address") : loadBtcKey("owner-source").address, esplora);
}

/**
 * The harbor key in use. A harbor must be fresh (no history), so once one has received coins the
 * owner rotates with `casa harbor new`; older harbor keys are kept, since they may hold coins.
 */
export function currentHarborLabel(): string {
  const f = join(loadConfig().identityDir, "harbor.current");
  if (!existsSync(f)) return "owner-harbor";
  const label = readFileSync(f, "utf8").trim();
  if (!/^owner-harbor(-[0-9]{1,13})?$/.test(label)) throw new AppError("BAD_REQUEST", `bad harbor pointer in ${f}`);
  return label;
}

/** Creates a fresh harbor key and makes it current. Refuses while a live plan pays the current one. */
export async function newHarbor() {
  const old = currentHarborLabel();
  const label = `owner-harbor-${Date.now()}`;
  const key = createBtcKey(label);
  writeFileSync(join(loadConfig().identityDir, "harbor.current"), label + "\n", { mode: 0o600 });
  return { previous: (() => { try { return loadBtcKey(old).address; } catch { return null; } })(), harbor: key.address, label };
}

export async function harborCheck(address?: string) {
  const harbor = address ? signetAddress(address, "address") : loadBtcKey(currentHarborLabel()).address;
  return { harbor, ...(await checkHarbor(harbor, [loadBtcKey("owner-source").address], esplora)) };
}

// ---------------- keepers ----------------

export function cardNames(): string[] {
  return readdirSync(cfg.cardsDir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((n) => KEEPER_NAME_RE.test(n)).sort();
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
    // Names were validated by validatePlanRequest; check again so no path ever reaches readCard.
    if (!KEEPER_NAME_RE.test(name)) throw new AppError("BAD_REQUEST", `bad keeper name ${JSON.stringify(name).slice(0, 40)}`);
    let card;
    try { card = readCard(name); } catch { throw new AppError("KEEPER_CARD_INVALID", `no recipient card for keeper ${name}`); }
    let evm: Hex;
    try { evm = evmOf(card.address); } catch { throw new AppError("KEEPER_CARD_INVALID", `keeper ${name}: card address is not a qor1 address`); }
    const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [evm] });
    const active = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "isActive", args: [evm] });
    if (!active) throw new AppError("BAD_REQUEST", `keeper ${name} (${evm}) is not active`);
    let verified;
    try {
      // The bonded-hash comparison is done right below, by value, so a mismatch maps to
      // KEM_MISMATCH rather than KEEPER_CARD_INVALID.
      verified = await verifyKeeperCard(card, { address: card.address, allowUnbonded: true });
    } catch (err) {
      const e = toAppError(err);
      if (e.code === "RATE_LIMITED") throw e;
      throw new AppError("KEEPER_CARD_INVALID", `keeper ${name}: ${(err as Error).message}`);
    }
    // Compare the KEM key hash ourselves so a mismatch maps to KEM_MISMATCH by value, not by message text.
    if (verified.kemKeyHash.toLowerCase() !== info.kemKeyHash.toLowerCase()) {
      throw new AppError("KEM_MISMATCH", `keeper ${name}: the ML-KEM key on chain doesn't match the hash bonded in CasaKeepers`, { keeper: name });
    }
    res.push({ name, target: { evm, recipient: verified.recipient } });
  }
  return res;
}

// ---------------- plans ----------------

/** Plan-creation input: the untrusted API body or the CLI flags, validated by validatePlanRequest. */
export type CreatePlanOptions = Record<string, unknown>;

const outpointKey = (o: { txid: string; vout: number }) => `${o.txid}:${o.vout}`;

/**
 * SPEC_CHANGES §2: refuse to re-seal UTXOs that a CANCELLED or COMPROMISED plan still covers (its
 * pre-signed transaction stays valid until they are spent), unless (a) they were revoked (spent,
 * so they can't be among `utxos`), (b) the old plan pays the same harbor, or (c) the owner
 * explicitly accepts it.
 */
async function resealGuard(utxos: Utxo[], harbor: string, override: boolean, log: (m: string) => void) {
  const d = deployments();
  const mine = new Set(utxos.map(outpointKey));
  const blocking: { planId: Hex; state: string; harbor: string; outpoints: string[] }[] = [];
  for (const r of listPlanRecords()) {
    const covered = r.outpoints.map(outpointKey).filter((k) => mine.has(k));
    if (covered.length === 0) continue;
    const pl = await getPlan(d, r.planId);
    if (pl.state !== PlanState.CANCELLED && pl.state !== PlanState.COMPROMISED) continue;
    if (r.harbor === harbor) continue;
    blocking.push({ planId: r.planId, state: pl.stateName, harbor: r.harbor, outpoints: covered });
  }
  if (blocking.length === 0) return;
  const what = blocking.map((b) => `${b.planId} (${b.state}, pays ${b.harbor})`).join("; ");
  if (!override) {
    throw new AppError(
      "BAD_REQUEST",
      `refusing to re-seal UTXOs still covered by ${what}: that pre-signed transaction stays valid until the UTXOs are spent. ` +
        "Run `casa revoke <planId>` first, keep the same harbor, or pass --i-understand-old-tx-is-live (API: iUnderstandOldTxIsLive: true).",
      { plans: blocking },
      409,
    );
  }
  log(`WARNING: re-sealing UTXOs still covered by ${what}. The old pre-signed transaction stays valid until they are spent.`);
}

export async function createPlan(input: CreatePlanOptions, log: (m: string) => void = () => {}) {
  const o = validatePlanRequest(input); // before any file, card or chain access
  return withCreateLock(() => createPlanLocked(o, log));
}

async function createPlanLocked(o: ValidPlanRequest, log: (m: string) => void) {
  const d = deployments();
  const id = await owner();
  const src = loadBtcKey("owner-source");
  const harbor = loadBtcKey(currentHarborLabel());
  const policy = Policy[o.policy];
  const triggers = triggerMask(o.triggers);
  const fee = parseEther(o.feeQor);
  const heartbeatPeriod = BigInt(o.heartbeatSeconds);
  const rungId = triggers & TRIGGER.RUNG ? BigInt(o.rungId) : 0n;

  const minFeePerShare = (await publicClient().readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "minFeePerShare" })) as bigint;
  if (fee < minFeePerShare * BigInt(o.threshold)) {
    throw new AppError("BAD_REQUEST", `feeQor must be at least ${formatEther(minFeePerShare * BigInt(o.threshold))} QOR (CasaPlans.minFeePerShare × threshold)`, { field: "feeQor" });
  }
  const h = await checkHarbor(harbor.address, [src.address], esplora);
  if (!h.ok) throw new AppError("HARBOR_USED", `harbor refused: ${h.reasons.join("; ")}`, h.reasons);
  const scan = await scanAddress(src.address, esplora);
  const utxos = scan.utxos.filter((u) => u.value >= 294n);
  if (utxos.length === 0) throw new AppError("NO_UTXOS", `no spendable UTXOs at ${src.address}; fund it from a signet faucet`);
  await resealGuard(utxos, harbor.address, o.iUnderstandOldTxIsLive, log);
  if (rungId) {
    const rungAddr = await publicClient().readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [rungId] });
    if (/^0x0+$/.test(rungAddr)) throw new AppError("BAD_REQUEST", `rung ${rungId} doesn't exist`);
  }

  const ks = await resolveKeepers(o.keepers);
  const plan = await buildPlan({
    owner: id.evm, utxos, srcKey: src.key, harbor: harbor.address, keepers: ks.map((k) => k.target),
    threshold: o.threshold, policy, triggers, heartbeatPeriod, rungId,
  });
  log(`planId ${plan.planId}`);
  log(`  ${utxos.length} UTXO(s), ${utxos.reduce((s, u) => s + u.value, 0n)} sats → ${harbor.address}`);
  log(`  bundle ${plan.sizes.bundleBytes} B, envelopes ${plan.sizes.envelopeBytes.join("/")} B, outputsCommitment ${plan.params.outputsCommitment}`);

  // planId is deterministic (owner, salt): record the outpoints before anything is sent.
  const record: PlanRecord = {
    planId: plan.planId, salt: plan.salt, status: "pending", createdAt: new Date().toISOString(), source: src.address, harbor: harbor.address,
    outpoints: utxos.map((u) => ({ txid: u.txid, vout: u.vout, value: u.value.toString() })), keepers: ks.map((k) => ({ name: k.name, evm: k.target.evm })),
    threshold: o.threshold, policy: o.policy, triggers: o.triggers, rungId: rungId.toString(), demo: o.demo,
  };
  savePlan(record);
  let sent;
  try {
    sent = await sendEvm(
      id,
      { address: d.casaPlans, abi: casaPlansAbi, functionName: "createPlan", args: [plan.params as never, plan.bundleCiphertext, plan.envelopes], value: fee },
      ownerWindow(d, fee),
    );
  } catch (err) {
    const e = toAppError(err);
    updatePlan(plan.planId, { lastError: `${e.code}: ${e.message}`.slice(0, 300) });
    throw e;
  }
  updatePlan(plan.planId, { status: "confirmed", txHash: sent.hash, block: sent.receipt.blockNumber.toString(), lastError: undefined });
  log(`  createPlan ${explorerTx(sent.hash)}`);
  return {
    planId: plan.planId, txHash: sent.hash, bundleBytes: plan.sizes.bundleBytes, envelopeBytes: plan.sizes.envelopeBytes,
    outputsCommitment: plan.params.outputsCommitment, explorer: explorerTx(sent.hash),
  };
}

/** Keeper health endpoints (a hint only: they are the keepers' own claims). Port = KEEPER_HEALTH_PORT base (9100) + keeper number. */
async function keeperHealth(): Promise<Map<string, any>> {
  const base = Number(process.env.KEEPER_HEALTH_PORT ?? 9100);
  const m = new Map<string, any>();
  if (!Number.isInteger(base) || base < 1 || base > 65000) return m;
  await Promise.all(cardNames().map(async (n) => {
    const port = base + Number(n.replace(/\D/g, "") || 0);
    if (port > 65535) return;
    const h = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) }).then((r) => r.json()).catch(() => null);
    if (h?.evm) m.set(String(h.evm).toLowerCase(), h);
  }));
  return m;
}

export async function planView(planId: Hex) {
  const d = deployments();
  const pl = await getPlan(d, planId);
  if (pl.state === PlanState.NONE) throw notFound("unknown plan");
  const rec = loadPlanRecord(planId);
  const from = await planCreationBlock(d, planId, rec?.block, pl.createdAt);
  if (rec && !rec.block) updatePlan(planId, { block: from.toString() });
  const released = pl.state === PlanState.RELEASED;
  const [events, health] = await Promise.all([planEvents(d, planId, from), keeperHealth()]);
  const posted = postedFrom(events);
  const reports = executionReportsFrom(events);
  const bundle = released && !rec ? await releasedBundle(pl, events).catch(() => null) : null;
  const names = Object.fromEntries((rec?.keepers ?? []).map((k) => [k.evm.toLowerCase(), k.name]));
  const pub = publicClient();
  const marks = [...health.values()].map((h) => h.assignedPlans?.find((p: any) => p.planId === planId)).filter(Boolean);
  const keeperRows = await Promise.all(pl.keepers.map(async (k, i) => {
    const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [k] });
    const h = health.get(k.toLowerCase());
    const mark = h?.assignedPlans?.find((p: any) => p.planId === planId);
    return {
      // acked: the keeper's own health endpoint (a hint). null only when it can't be reached; a
      // reachable keeper that hasn't seen the plan yet (it polls) is false, "not checked yet".
      idx: i, name: names[k.toLowerCase()] ?? null, address: k, acked: mark ? !!mark.acked : h ? false : null, ackSource: "keeper-health",
      posted: posted.has(i), leaked: ((pl.leakedBitmap >> BigInt(i)) & 1n) === 1n, bond: formatEther(info.bond), active: info.active, link: explorerAddr(k),
    };
  }));

  // Execution: the on-chain ExecutionReported log is authoritative; keeper health is a fallback hint.
  const alreadyMoved = marks.some((m: any) => m.executed === "already-moved");
  let execution: { txid: string | null; confirmations: number; confirmed: boolean; link?: string; source: string | null; alreadyMoved: boolean; reports: number } =
    { txid: null, confirmations: 0, confirmed: false, source: null, alreadyMoved, reports: reports.length };
  for (const r of [...reports].reverse()) {
    const s = await btcStatus(r.txid);
    if (s || !execution.txid) {
      execution = { ...execution, txid: r.txid, link: mempoolTx(r.txid), source: "ExecutionReported", confirmations: s?.confirmations ?? 0, confirmed: !!s?.status.confirmed };
    }
    if (s) break;
  }
  if (!execution.txid) {
    const hinted = marks.map((m: any) => m.executed).find((x: unknown) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x));
    if (hinted) {
      const s = await btcStatus(hinted);
      execution = { ...execution, txid: hinted, link: mempoolTx(hinted), source: "keeper-health", confirmations: s?.confirmations ?? 0, confirmed: !!s?.status.confirmed };
    }
  }
  return {
    planId, owner: pl.owner, state: pl.stateName, policy: pl.policyName, triggers: pl.triggers, threshold: pl.threshold, n: pl.n,
    keepers: keeperRows, sharesPosted: pl.sharesPosted, releaseNotBefore: pl.releaseNotBefore.toString(), triggerKind: pl.triggerKind,
    lastHeartbeat: Number(pl.lastHeartbeat), heartbeatPeriod: Number(pl.heartbeatPeriod), nonce: pl.nonce.toString(),
    feePool: formatEther(pl.feesHeld), feePerShare: formatEther(pl.feePerShare), rung: pl.rung, rungId: pl.rungId.toString(),
    outputs: rec ? rec.outpoints.map((o) => ({ value: o.value, address: rec.harbor })) : bundle?.outputs ?? [],
    harbor: rec?.harbor ?? bundle?.harbor ?? null, source: rec?.source ?? null, outputsCommitment: pl.outputsCommitment, bundleHash: pl.bundleHash,
    execution, demo: rec?.demo ?? false, link: rec?.txHash ? explorerTx(rec.txHash) : null, createdAtBlock: from.toString(),
    record: rec ? { status: rec.status ?? "confirmed", lastError: rec.lastError ?? null } : null, revocation: rec?.revocation ?? null,
  };
}

export function plans() {
  return listPlanRecords()
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((p) => ({ planId: p.planId, createdAt: p.createdAt, policy: p.policy, triggers: p.triggers, demo: p.demo, status: p.status ?? "confirmed", block: p.block ?? null }));
}

// ---------------- owner actions (ML-DSA-87) ----------------

/**
 * The exact bytes to sign, built locally from the plan's on-chain nonce (never taken from the RPC).
 * The RPC's ownerMessageFor is read as a cross-check: any difference refuses the action.
 */
export async function actionMessage(action: ActionName, planId: Hex): Promise<Hex> {
  return (await prepareAction(action, planId)).messageHex;
}

export async function prepareAction(action: ActionName, planId: Hex, opts: { checkOwner?: boolean } = {}) {
  if (!Object.hasOwn(ACTIONS, action)) throw new AppError("BAD_REQUEST", "action must be panic|approve|cancel|heartbeat");
  const d = deployments();
  const pl = await getPlan(d, planId);
  if (pl.state === PlanState.NONE) throw notFound("unknown plan");
  if (opts.checkOwner !== false) {
    const id = await owner();
    if (pl.owner.toLowerCase() !== id.evm.toLowerCase()) throw new AppError("BAD_REQUEST", "this plan belongs to another owner");
  }
  const messageHex = buildOwnerMessage(action, planId, pl.nonce, d.casaPlans);
  const rpc = (await publicClient().readContract({
    address: d.casaPlans, abi: casaPlansAbi, functionName: "ownerMessageFor", args: [stringToHex(ACTIONS[action]), planId],
  })) as Hex;
  if (rpc.toLowerCase() !== messageHex.toLowerCase()) {
    throw new AppError("MESSAGE_CHANGED", "the RPC's ownerMessageFor differs from the message built locally from the plan's nonce; refusing to sign. Retry; if it persists, the RPC is not trustworthy.", { reason: "rpc-mismatch", local: messageHex, rpc });
  }
  return {
    action, planId, nonce: pl.nonce.toString(), messageHex, signatureBytes: ML_DSA_87_SIGNATURE_BYTES,
    warning: action === "cancel" ? await cancelWarning(planId) : undefined,
  };
}

/** Soft-cancel warning (SPEC_CHANGES §2): cancel is not revocation. Names the plan's harbor. */
export async function cancelWarning(planId: Hex): Promise<string> {
  const pl = await getPlan(deployments(), planId);
  const rec = loadPlanRecord(planId);
  const harbor = rec?.harbor ?? (() => { try { return `the plan's harbor (current harbor key ${loadBtcKey(currentHarborLabel()).address})`; } catch { return "the plan's harbor"; } })();
  const n = Math.max(0, pl.threshold - pl.sharesPosted);
  return `Cancelling stops honest keepers, but the pre-signed transaction stays valid. ${n} colluding keeper(s) can still send these coins to ${harbor}. To revoke it, run \`casa revoke ${planId}\` (spends the source UTXOs).`;
}

export async function ownerAction(action: ActionName, planId: Hex, opts: { expectMessageHex?: Hex } = {}) {
  const d = deployments();
  const id = await owner();
  const prep = await prepareAction(action, planId);
  assertSameMessage(opts.expectMessageHex, prep.messageHex);
  const sig = pqSign(id, prep.messageHex);
  try {
    const { hash } = await sendEvm(id, { address: d.casaPlans, abi: casaPlansAbi, functionName: action, args: [planId, sig] }, ownerWindow(d));
    return { txHash: hash, messageHex: prep.messageHex, signatureBytes: (sig.length - 2) / 2, link: explorerTx(hash) };
  } catch (err) {
    throw toAppError(err);
  }
}

// ---------------- revoke (SPEC_CHANGES §2) ----------------

interface Outspend {
  spent: boolean;
  txid?: string;
  status?: { confirmed: boolean; block_height?: number };
}

async function outspend(o: { txid: string; vout: number }): Promise<Outspend> {
  const url = `${esplora.base}/tx/${o.txid}/outspend/${o.vout}`;
  let r: Response;
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    throw new AppError("INTERNAL", `couldn't read the spend status of ${outpointKey(o)}: ${(err as Error).message}`);
  }
  if (r.status === 429) throw new AppError("RATE_LIMITED", "mempool.space is rate limiting; retry shortly");
  if (!r.ok) throw new AppError("INTERNAL", `couldn't read the spend status of ${outpointKey(o)} (HTTP ${r.status})`);
  return (await r.json()) as Outspend;
}

/**
 * Spends every still-unspent source UTXO of the plan with SIGHASH_ALL to a fresh owner address.
 * Inputs whose spend is only pending (e.g. an evacuation in the mempool) are included, at a fee
 * high enough to replace it (BIP125). Returns at broadcast: it is not final until it confirms.
 */
export async function revoke(planId: Hex, to?: string) {
  const rec = loadPlanRecord(planId);
  if (!rec) throw notFound(`no local record for ${planId}; revoke needs the plan's source outpoints`);
  const src = loadBtcKey("owner-source");
  if (rec.source !== src.address) throw new AppError("BAD_REQUEST", `the plan's source ${rec.source} isn't the current source key ${src.address}`);
  if (to !== undefined) signetAddress(to, "to");

  const spends = await Promise.all(rec.outpoints.map(async (o) => ({ o, s: await outspend(o) })));
  const gone = spends.filter((x) => x.s.spent && x.s.status?.confirmed);
  const pending = spends.filter((x) => x.s.spent && !x.s.status?.confirmed);
  const live = spends.filter((x) => !x.s.spent);
  const alreadySpent = gone.map((x) => ({ txid: x.o.txid, vout: x.o.vout, spentBy: x.s.txid ?? null }));
  if (live.length + pending.length === 0) {
    if (rec.revocation && gone.every((x) => x.s.txid === rec.revocation!.txid) && !rec.revocation.confirmedAt) {
      updatePlan(planId, { revocation: { ...rec.revocation, confirmedAt: new Date().toISOString() } });
    }
    throw new AppError("NOTHING_TO_REVOKE", "every source UTXO of this plan is already spent in a confirmed transaction", { alreadySpent });
  }
  // Our own revocation already pending for exactly these inputs: report it, don't replace it.
  const prev = rec.revocation;
  if (prev && live.length === 0 && pending.every((x) => x.s.txid === prev.txid)) {
    return { status: "broadcast" as const, txid: prev.txid, inputs: prev.inputs, link: mempoolTx(prev.txid), to: prev.to, feeRate: prev.feeRate, replaces: [], alreadySpent, rebroadcast: false };
  }

  const script = bytesHex(p2wpkhScript(src.key.publicKey));
  const inputs = [...live, ...pending].map((x) => ({ txid: x.o.txid, vout: x.o.vout, value: BigInt(x.o.value), script }) as Utxo);
  // Fee: 2 × the keepers' evacuation rate (min 2 sat/vB), and enough to replace pending spends.
  const evacRate = await recommendedFeeRate(esplora, 2, 2);
  let feeRate = Math.max(2, evacRate * 2);
  const replaces = [...new Set(pending.map((x) => x.s.txid).filter((t): t is string => !!t))];
  if (replaces.length) {
    const vsize = 10.5 + 68 * inputs.length + 31;
    const txs = await Promise.all(replaces.map((t) => fetchJson<{ fee: number; weight: number }>(`${esplora.base}/tx/${t}`)));
    const fees = txs.reduce((s, t) => s + (t?.fee ?? 0), 0);
    const maxRate = Math.max(0, ...txs.map((t) => (t ? t.fee / (t.weight / 4) : 0)));
    feeRate = Math.max(feeRate, Math.ceil(maxRate) + 1, Math.ceil((fees + vsize + 1) / vsize) + 1);
  }
  const dest = to ?? createBtcKey(`owner-revoked-${planId.slice(2, 10)}-${Date.now() % 100000}`).address;
  let rev;
  try {
    rev = buildRevocation({ utxos: inputs, srcKey: src.key, to: dest, feeRateSatVb: feeRate });
  } catch (err) {
    throw new AppError("BAD_REQUEST", `can't build the revocation: ${(err as Error).message}`);
  }
  let txid: string;
  try {
    txid = await broadcast(rev.txHex, esplora);
  } catch (err) {
    if (err instanceof AlreadyMovedError) throw new AppError("NOTHING_TO_REVOKE", "the source UTXOs were spent meanwhile", { alreadySpent });
    if (err instanceof MempoolConflictError) throw new AppError("INTERNAL", `the mempool refused the replacement: ${err.message.slice(0, 200)}`, { kind: "mempool-conflict" });
    throw toAppError(err);
  }
  const outpoints = inputs.map((u) => ({ txid: u.txid, vout: u.vout }));
  updatePlan(planId, { revocation: { txid, inputs: outpoints, to: dest, feeRate, broadcastAt: new Date().toISOString() } });
  return {
    status: "broadcast" as const, txid, inputs: outpoints, link: mempoolTx(txid), to: dest, sats: rev.value.toString(), feeSats: rev.feeSats.toString(),
    feeRate, replaces, alreadySpent, rebroadcast: true,
  };
}

/** Confirmation status of a revocation; records confirmedAt once it confirms. */
export async function revocationStatus(planId: Hex, txid: string) {
  const s = await btcStatus(txid);
  if (s?.status.confirmed) {
    const rec = loadPlanRecord(planId);
    if (rec?.revocation?.txid === txid && !rec.revocation.confirmedAt) updatePlan(planId, { revocation: { ...rec.revocation, confirmedAt: new Date().toISOString() } });
  }
  return { known: !!s, confirmed: !!s?.status.confirmed, blockHeight: s?.status.block_height ?? null, confirmations: s?.confirmations ?? 0 };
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
