// Public read-only preview of `casa serve` (for the hosted dashboard). It holds NO keys: every
// value comes from public chain data, Esplora, and a baked config of public addresses and keeper
// cards. Every write route answers 403 READ_ONLY: signing only ever happens in the local CLI.
// The harbor stays private until a plan is RELEASED (then the bundle, and so the harbor, is public).
import type { IncomingMessage, ServerResponse } from "node:http";
import { formatEther, type Hex } from "viem";
import { PlanState, casaKeepersAbi, casaPlansAbi, coalmineRegistryAbi, coalmineRungAbi, type Deployments } from "@casa/core";
import { addressToScript, scanAddress } from "@casa/btc";
import {
  balanceUqor,
  cosmosOf,
  decodeCasaLog,
  eventTopic,
  fmtQor,
  getPlan,
  loadConfig,
  pqcStatusOf,
  publicClient,
  verifyKeeperCard,
  windowStatusOf,
} from "@casa/qore";
import type { RecipientCard } from "@qorechain/qoreseal";
import { assertTestnet, buildOwnerMessage, executionReportsFrom, getLogsParallel, isActionName, planCreationBlock, planEvents, postedFrom, releasedBundle } from "./chain.js";
import { AppError, errorBody, toAppError } from "./errors.js";
import { EventHub } from "./events.js";
import { btcStatus, esplora, fetchJson, mempoolTx } from "./net.js";

export interface PreviewConfig {
  deployments: Deployments;
  cards: Record<string, RecipientCard>;
  owner: { evm: Hex; cosmos: string };
  /** `harbor` is ignored if present (S6): it is never served before a release. */
  signet: { source: string; harbor?: string };
  /** Plan ids to label as demo plans. Everything else is demo: false. */
  demoPlans?: string[];
  /** PlanCreated logs up to `toBlock`, baked at build time so a cold instance needn't rescan them. */
  planIndex?: { toBlock: number; plans: { planId: Hex; owner: Hex; block: number; policy: number; triggers: number }[] };
}

const explorer = loadConfig().explorer;
export const GET_CACHE_CONTROL = "public, s-maxage=15, stale-while-revalidate=60";
const SSE_BUDGET_MS = 24_000; // end the stream before the 25 s mark; EventSource reconnects
const SSE_BACKFILL_BLOCKS = 20_000n;

const HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
};

const toJson = (body: unknown) => JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
function json(res: ServerResponse, status: number, body: unknown, method = "GET") {
  res.writeHead(status, {
    ...HEADERS,
    "content-type": "application/json",
    "cache-control": status === 200 ? GET_CACHE_CONTROL : "no-store",
  });
  res.end(method === "HEAD" ? undefined : toJson(body));
}
const fail = (res: ServerResponse, e: AppError) => json(res, e.status, errorBody(e));
const readOnly = (res: ServerResponse) =>
  json(res, 403, { error: { code: "READ_ONLY", message: "This is a public read-only preview. Signing happens only in the local casa CLI, where the keys live.", detail: {} } });

// ---------------- module-scope state (one per warm instance) ----------------

const CACHE_MAX = 200;
const FAILURE_TTL_MS = 5_000;
type Entry = { at: number; ttl: number; v?: unknown; err?: unknown; p?: Promise<unknown> };
const cache = new Map<string, Entry>();

function remember(key: string, e: Entry) {
  cache.delete(key);
  cache.set(key, e);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
}

/** Single-flight LRU cache: concurrent callers share one in-flight promise; failures are cached for 5 s. */
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) {
    if (hit.p) return hit.p as Promise<T>;
    if (Date.now() - hit.at < (hit.err !== undefined ? FAILURE_TTL_MS : hit.ttl)) {
      remember(key, hit);
      if (hit.err !== undefined) throw hit.err;
      return hit.v as T;
    }
  }
  const p = fn().then(
    (v) => { remember(key, { at: Date.now(), ttl: ttlMs, v }); return v; },
    (err) => { remember(key, { at: Date.now(), ttl: ttlMs, err: err ?? new Error("failed") }); throw err; },
  );
  remember(key, { at: Date.now(), ttl: ttlMs, p });
  return p;
}
export const _cacheSize = () => cache.size;

interface IndexedPlan { planId: Hex; owner: Hex; block: bigint; policy: number; triggers: number }
interface PlanIndex { cursor: bigint; plans: Map<string, IndexedPlan>; inflight: Promise<void> | null }
const indexes = new Map<string, PlanIndex>();

/** Every PlanCreated log, kept with an incremental cursor: each call scans only new blocks. */
function syncPlanIndex(d: Deployments, seed?: PreviewConfig["planIndex"]): Promise<PlanIndex> {
  const key = d.casaPlans.toLowerCase();
  let ix = indexes.get(key);
  if (!ix) {
    // A baked index (preview-config.ts) means a cold instance only scans blocks after the build.
    ix = { cursor: seed ? BigInt(seed.toBlock) : 0n, plans: new Map(), inflight: null };
    for (const p of seed?.plans ?? []) {
      ix.plans.set(p.planId.toLowerCase(), { planId: p.planId, owner: p.owner, block: BigInt(p.block), policy: p.policy, triggers: p.triggers });
    }
    indexes.set(key, ix);
  }
  const state = ix;
  if (!state.inflight) {
    state.inflight = (async () => {
      const head = await publicClient().getBlockNumber();
      const from = state.cursor === 0n ? BigInt(d.deployedAtBlock) : state.cursor + 1n;
      if (from > head) return;
      const logs = await getLogsParallel({ address: d.casaPlans, fromBlock: from, toBlock: head, topics: [eventTopic("PlanCreated")] });
      for (const l of logs) {
        const e = decodeCasaLog(l);
        if (e?.name !== "PlanCreated") continue;
        state.plans.set(String(e.args.planId).toLowerCase(), {
          planId: e.args.planId, owner: e.args.owner, block: e.blockNumber, policy: Number(e.args.policy), triggers: Number(e.args.triggers),
        });
      }
      state.cursor = head;
    })().finally(() => { state.inflight = null; });
  }
  return state.inflight.then(() => state);
}

const hubs = new Map<string, EventHub>();
/** One EventHub per warm instance, shared by every SSE connection. */
function sharedHub(d: Deployments): EventHub {
  const key = d.casaPlans.toLowerCase();
  let hub = hubs.get(key);
  if (!hub) hubs.set(key, (hub = new EventHub({ d, backfillBlocks: SSE_BACKFILL_BLOCKS, demoPath: null })));
  return hub;
}

function triggerNames(mask: number): string[] {
  return [["PANIC", 1], ["HEARTBEAT", 2], ["RUNG", 4]].filter(([, b]) => (mask & (b as number)) !== 0).map(([n]) => n as string);
}
const POLICY = ["MONITOR", "REQUIRE_APPROVAL", "PRE_AUTHORIZED"];

// ---------------- handler ----------------

export interface ReadOnlyOptions {
  /** How long one /api/events stream stays open before the client reconnects. Default 24 s (Vercel, 30 s limit). */
  sseBudgetMs?: number;
}

export function createReadOnlyHandler(cfg: PreviewConfig, opts: ReadOnlyOptions = {}) {
  const sseBudgetMs = opts.sseBudgetMs ?? SSE_BUDGET_MS;
  const d = cfg.deployments;
  assertTestnet(d);
  const pub = publicClient();
  const demoPlans = new Set((cfg.demoPlans ?? []).map((p) => p.toLowerCase()));
  const isDemo = (planId: string) => demoPlans.has(planId.toLowerCase());
  const ns = d.casaPlans.toLowerCase();

  const params = () => cached(`${ns}:params`, 300_000, async () => {
    const [minBond, minFeePerShare] = await Promise.all([
      pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "minBond" }) as Promise<bigint>,
      pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "minFeePerShare" }) as Promise<bigint>,
    ]);
    return { minBondQor: formatEther(minBond), minFeePerShareQor: formatEther(minFeePerShare) };
  });

  const identity = () => cached(`${ns}:identity`, 15_000, async () => {
    const [bal, pq, win] = await Promise.all([
      balanceUqor(cfg.owner.cosmos).catch(() => 0n),
      pqcStatusOf(cfg.owner.cosmos).catch(() => ({ registered: false, possessionProven: undefined })),
      windowStatusOf(cfg.owner.cosmos).catch(() => null),
    ]);
    // matches: the chain's possession proof when it reports one; otherwise registration alone.
    const matches = pq.possessionProven !== undefined ? pq.registered && pq.possessionProven === true : pq.registered;
    return {
      role: "owner", name: "main", cosmos: cfg.owner.cosmos, evm: cfg.owner.evm, balance: fmtQor(bal),
      pqc: { registered: pq.registered, matches, possessionProven: pq.possessionProven ?? null }, window: win,
      signetSource: cfg.signet.source, signetHarbor: null, harborHidden: true, readOnly: true,
      params: await params(),
    };
  });

  const keepers = () => cached(`${ns}:keepers`, 30_000, async () => {
    const all = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "allKeepers" });
    return Promise.all(all.map(async (evm) => {
      const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [evm] });
      const cosmos = cosmosOf(evm);
      const name = Object.keys(cfg.cards).find((n) => cfg.cards[n]!.address === cosmos) ?? null;
      let cardValid = false;
      if (name) {
        try { await verifyKeeperCard(cfg.cards[name]!, { address: cosmos, expectedKemKeyHash: info.kemKeyHash }); cardValid = true; } catch {}
      }
      return {
        name, address: evm, cosmos, bond: formatEther(info.bond), active: info.active && info.exitRequestedAt === 0n,
        slashed: !info.active && info.bond === 0n && info.registeredAt !== 0n, kemMatches: cardValid, cardValid, link: `${explorer}/address/${evm}`,
      };
    }));
  });

  const coalmine = () => cached(`${ns}:coalmine`, 20_000, async () => {
    const count = (await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungCount" })) as bigint;
    const rungs = [];
    for (let i = 1n; i <= count; i++) {
      const addr = (await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [i] })) as Hex;
      const read = (fn: string) => pub.readContract({ address: addr, abi: coalmineRungAbi, functionName: fn as never }) as Promise<any>;
      const [state, bits, category, solver, bounty, brokenAt] = await Promise.all(["state", "bits", "category", "solver", "bounty", "brokenAt"].map(read));
      rungs.push({
        rungId: i.toString(), address: addr, state: ["DEPLOYED", "ACTIVE", "BROKEN"][Number(state)], bits: Number(bits),
        category: ["CLASSICAL_BENCHMARK", "QUANTUM_HARDWARE_CLAIM", "REPRODUCED_QUANTUM_RESULT", "CONFIRMED_VULNERABILITY", "ALGORITHM_ADVISORY"][Number(category)],
        solver: /^0x0+$/.test(solver) ? null : solver, bounty: formatEther(bounty), brokenAt: Number(brokenAt) || null,
        link: `${explorer}/address/${addr}`, backup: addr.toLowerCase() === d.coalmineRungBackup.toLowerCase(),
      });
    }
    return { registry: d.coalmineRegistry, rungs };
  });

  /** The owner's plans, from public PlanCreated logs (the owner is an indexed topic). */
  const plans = () => cached(`${ns}:plans`, 15_000, async () => {
    const ix = await syncPlanIndex(d, cfg.planIndex);
    return [...ix.plans.values()]
      .filter((p) => p.owner.toLowerCase() === cfg.owner.evm.toLowerCase())
      .sort((a, b) => (a.block < b.block ? 1 : a.block > b.block ? -1 : 0))
      .map((p) => ({
        planId: p.planId, block: p.block.toString(), createdAt: "", policy: POLICY[p.policy], triggers: triggerNames(p.triggers), demo: isDemo(p.planId),
      }));
  });

  /** The bitcoin transaction's outputs minus the keeper's change (the last output): a fallback when the bundle can't be rebuilt. */
  const txUserOutputs = async (txid: string) => {
    const tx = await fetchJson<{ vout: { scriptpubkey_address?: string; value: number }[] }>(`${esplora.base}/tx/${txid}`);
    if (!tx || tx.vout.length < 2) return null;
    return tx.vout.slice(0, -1).map((o) => ({ value: String(o.value), address: o.scriptpubkey_address ?? "" }));
  };

  const planView = (planId: Hex) => cached(`${ns}:plan:${planId.toLowerCase()}`, 5_000, async () => {
    const pl = await getPlan(d, planId);
    if (pl.state === PlanState.NONE) return null;
    // Don't wait for a cold PlanCreated index: the plan's createdAt locates its block directly.
    const known = indexes.get(d.casaPlans.toLowerCase())?.plans.get(planId.toLowerCase());
    const from = await planCreationBlock(d, planId, known?.block, pl.createdAt);
    const released = pl.state === PlanState.RELEASED;
    const events = await planEvents(d, planId, from);
    const posted = postedFrom(events);
    const reports = released ? executionReportsFrom(events) : [];
    const bundle = released ? await releasedBundle(pl, events).catch(() => null) : null;
    const names = Object.fromEntries(Object.entries(cfg.cards).map(([n, c]) => [c.address.toLowerCase(), n]));
    const keeperRows = await Promise.all(pl.keepers.map(async (k, i) => {
      const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [k] });
      // No `acked`: keeper ACKs aren't on chain, so the preview doesn't claim either way.
      return {
        idx: i, name: names[cosmosOf(k).toLowerCase()] ?? null, address: k, posted: posted.has(i),
        leaked: ((pl.leakedBitmap >> BigInt(i)) & 1n) === 1n, bond: formatEther(info.bond), active: info.active, link: `${explorer}/address/${k}`,
      };
    }));

    let execution: { txid: string | null; confirmations: number; confirmed: boolean; link?: string; source: string | null; reports: number } =
      { txid: null, confirmations: 0, confirmed: false, source: null, reports: reports.length };
    for (const r of [...reports].reverse()) {
      const s = await btcStatus(r.txid);
      if (s || !execution.txid) {
        execution = { ...execution, txid: r.txid, link: mempoolTx(r.txid), source: "ExecutionReported", confirmations: s?.confirmations ?? 0, confirmed: !!s?.status.confirmed };
      }
      if (s) break;
    }
    // Outputs and harbor only once RELEASED (before that only the commitment is public).
    let outputs: { value: string; address: string }[] = [];
    let harbor: string | null = null;
    if (released) {
      if (bundle) {
        outputs = bundle.outputs;
        harbor = bundle.harbor;
      } else if (execution.txid) {
        outputs = (await txUserOutputs(execution.txid)) ?? [];
        harbor = outputs[0]?.address || null;
      }
    }
    return {
      planId, owner: pl.owner, state: pl.stateName, policy: pl.policyName, triggers: pl.triggers, threshold: pl.threshold, n: pl.n,
      keepers: keeperRows, sharesPosted: pl.sharesPosted, releaseNotBefore: pl.releaseNotBefore.toString(), triggerKind: pl.triggerKind,
      lastHeartbeat: Number(pl.lastHeartbeat), heartbeatPeriod: Number(pl.heartbeatPeriod), nonce: pl.nonce.toString(),
      feePool: formatEther(pl.feesHeld), feePerShare: formatEther(pl.feePerShare), rung: pl.rung, rungId: pl.rungId.toString(),
      outputs, outputsSource: released ? (bundle ? "bundle" : outputs.length ? "btc-tx" : null) : null, harbor, source: null,
      outputsCommitment: pl.outputsCommitment, bundleHash: pl.bundleHash, execution, createdAtBlock: from.toString(),
      demo: isDemo(planId), link: null, readOnly: true,
    };
  });

  const exposure = (address: string) => cached(`${ns}:exposure:${address}`, 60_000, () => scanAddress(address, esplora));

  async function events(req: IncomingMessage, res: ServerResponse) {
    res.writeHead(200, { ...HEADERS, "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write("retry: 2000\n\n");
    const hub = sharedHub(d);
    const deadline = Date.now() + sseBudgetMs;
    let open = true;
    let off = () => {};
    let wake: NodeJS.Timeout | null = null;
    let resolveSleep: (() => void) | null = null;
    const close = () => {
      if (!open) return;
      open = false;
      off();
      if (wake) clearTimeout(wake);
      resolveSleep?.();
      if (hub.listenerCount === 0) hub.stop();
      res.end(); // EventSource reconnects and dedupes by id
    };
    res.on("close", close); // the response closes when the client goes away
    const send = (e: unknown) => { if (open) res.write(`data: ${JSON.stringify(e)}\n\n`); };
    const withinBudget = <T,>(p: Promise<T>) => Promise.race([p, new Promise<void>((r) => { wake = setTimeout(r, Math.max(0, deadline - Date.now())); })]).finally(() => { if (wake) clearTimeout(wake); });
    try {
      await withinBudget(hub.init());
      if (open) {
        hub.backlog().forEach(send);
        off = hub.subscribe(send);
      }
      while (open && Date.now() < deadline - 1_000) {
        await withinBudget(hub.pollOnce({ minIntervalMs: 2_500 }).catch(() => {}));
        const ms = Math.min(3_000, deadline - Date.now());
        if (ms <= 0 || !open) break;
        await new Promise<void>((r) => { resolveSleep = r; wake = setTimeout(r, ms); });
      }
    } catch {}
    close();
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";
    try {
      if (method !== "GET" && method !== "HEAD") return readOnly(res);
      if (path === "/api/mode") return json(res, 200, { readOnly: true }, method);
      if (path === "/api/identity") return json(res, 200, await identity(), method);
      if (path === "/api/exposure") {
        const address = url.searchParams.get("address") ?? cfg.signet.source;
        try { addressToScript(address); } catch { return fail(res, new AppError("BAD_REQUEST", "address must be a valid signet address", { field: "address" })); }
        return json(res, 200, await exposure(address), method);
      }
      if (path === "/api/harbor") {
        return fail(res, new AppError("BAD_REQUEST", "The harbor stays private in the public preview; it is shown once a plan is released.", { hidden: true }, 404));
      }
      if (path === "/api/keepers") return json(res, 200, await keepers(), method);
      if (path === "/api/coalmine") return json(res, 200, await coalmine(), method);
      if (path === "/api/plans") return json(res, 200, await plans(), method);
      if (path === "/api/events") return events(req, res);
      const m = /^\/api\/plans\/(0x[0-9a-fA-F]{64})(?:\/(message))?$/.exec(path);
      if (m) {
        const planId = m[1]!.toLowerCase() as Hex;
        if (m[2] === "message") {
          const a = (url.searchParams.get("action") ?? "panic").toLowerCase();
          if (!isActionName(a)) return fail(res, new AppError("BAD_REQUEST", "action must be panic|approve|cancel|heartbeat"));
          const pl = await cached(`${ns}:plan-raw:${planId}`, 5_000, () => getPlan(d, planId));
          if (pl.state === PlanState.NONE) return fail(res, new AppError("BAD_REQUEST", "unknown plan", undefined, 404));
          const messageHex = buildOwnerMessage(a, planId, pl.nonce, d.casaPlans);
          return json(res, 200, { action: a, messageHex, nonce: pl.nonce.toString(), signatureBytes: 4627, readOnly: true }, method);
        }
        const v = await planView(planId);
        return v ? json(res, 200, v, method) : fail(res, new AppError("BAD_REQUEST", "unknown plan", undefined, 404));
      }
      return fail(res, new AppError("BAD_REQUEST", `no route ${path}`, undefined, 404));
    } catch (err) {
      const e = toAppError(err);
      if (res.headersSent) return void res.end();
      return fail(res, e.code === "RATE_LIMITED" || e.code === "BAD_REQUEST" ? e : new AppError("INTERNAL", e.message.slice(0, 300)));
    }
  };
}
