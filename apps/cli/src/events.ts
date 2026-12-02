// Merged live feed for the dashboard (spec §10.2 GET /api/events, App. D): CasaPlans and Coalmine
// logs, signet status of executed plans, and demo-attacker events. Each event has a stable id
// (source:txHash:logIndex) so clients can dedupe.
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import { Policy, TriggerKind, coalmineRegistryAbi, type Deployments } from "@casa/core";
import { decodeCasaLog, loadConfig, publicClient, repoRoot, type CasaEvent } from "@casa/qore";
import { getLogsParallel } from "./chain.js";
import { esplora, fetchJson, mempoolTx, type BtcTxStatus } from "./net.js";

export type Status = "pending" | "verified" | "actionable" | "informational";
export interface FeedEvent {
  id: string;
  ts: number;
  source: "coalmine" | "plans" | "keepers" | "btc" | "demo";
  type: string;
  status: Status;
  planId?: Hex;
  category?: string;
  data: Record<string, unknown>;
  link?: string;
  demo: boolean;
}

const STATUS: Record<string, Status> = {
  RungActivated: "informational", RungBroken: "verified", PolicyAdvisory: "informational", ApprovalRequested: "actionable",
  PlanCreated: "informational", PlanTriggered: "verified", SharePosted: "verified", PlanReleased: "verified",
  PlanCancelled: "informational", LeakProven: "verified", Heartbeat: "informational",
};
const CATEGORY = ["CLASSICAL_BENCHMARK", "QUANTUM_HARDWARE_CLAIM", "REPRODUCED_QUANTUM_RESULT", "CONFIRMED_VULNERABILITY", "ALGORITHM_ADVISORY"];

const SEEN_MAX = 5000;
const BACKLOG_MAX = 1000;
const RUNGS_REFRESH_MS = 15_000;
const BTC_RECHECK_MS = 30_000;
const DEMO_READ_MAX = 1 << 20;

const plain = (o: Record<string, unknown>) =>
  JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) as Record<string, unknown>;

export class EventHub {
  private events: FeedEvent[] = [];
  /** Insertion-ordered: the oldest ids are dropped past SEEN_MAX. */
  private seen = new Set<string>();
  private listeners = new Set<(e: FeedEvent) => void>();
  private last = 0n;
  private rungs: Hex[] = [];
  private rungsAt = 0;
  private blockTs = new Map<bigint, number>();
  private demoOffset = 0;
  private demoPartial: Buffer = Buffer.alloc(0);
  /** Signet txids of executed plans still waiting for a confirmation. */
  private watched = new Map<string, { planId: Hex; next: number }>();
  private cfg = loadConfig();
  private d: Deployments;
  private fromBlock?: bigint;
  private backfillBlocks?: bigint;
  private demoPath: string | null;
  private inflight: Promise<void> | null = null;
  private lastPollAt = 0;
  private initOnce: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  /**
   * `demoPath` null disables demo events. The first poll starts at `fromBlock`, or `backfillBlocks`
   * before the head, or the deploy block.
   */
  constructor(opts: { d: Deployments; fromBlock?: bigint; backfillBlocks?: bigint; demoPath?: string | null }) {
    this.d = opts.d;
    this.fromBlock = opts.fromBlock;
    this.backfillBlocks = opts.backfillBlocks;
    this.demoPath = opts.demoPath === undefined ? join(repoRoot(), "state", "demo-events.jsonl") : opts.demoPath;
  }

  subscribe(fn: (e: FeedEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  get listenerCount(): number {
    return this.listeners.size;
  }
  backlog(): FeedEvent[] {
    return [...this.events];
  }

  private push(e: FeedEvent) {
    if (this.seen.has(e.id)) return;
    this.seen.add(e.id);
    if (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.values().next().value!);
    this.events.push(e);
    if (this.events.length > BACKLOG_MAX) this.events.shift();
    for (const l of this.listeners) {
      try { l(e); } catch {}
    }
  }

  private async ts(block: bigint): Promise<number> {
    if (!this.blockTs.has(block)) {
      const b = await publicClient().getBlock({ blockNumber: block }).catch(() => null);
      if (!b) return Math.floor(Date.now() / 1000); // not cached: retried next time
      this.blockTs.set(block, Number(b.timestamp));
      if (this.blockTs.size > 2000) this.blockTs.delete(this.blockTs.keys().next().value!);
    }
    return this.blockTs.get(block)!;
  }

  private async refreshRungs() {
    const d = this.d;
    const pub = publicClient();
    const n = (await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungCount" })) as bigint;
    const out: Hex[] = [];
    for (let i = 1n; i <= n; i++) out.push((await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [i] })) as Hex);
    this.rungs = out;
    this.rungsAt = Date.now();
  }

  private async toFeed(e: CasaEvent): Promise<FeedEvent | null> {
    const isRung = this.rungs.some((r) => r.toLowerCase() === e.address.toLowerCase());
    const a = e.args;
    const base = {
      id: `${isRung ? "coalmine" : "plans"}:${e.txHash}:${e.logIndex}`, ts: await this.ts(e.blockNumber),
      source: (isRung ? "coalmine" : "plans") as FeedEvent["source"], link: `${this.cfg.explorer}/tx/${e.txHash}`, demo: false,
    };
    if (e.name === "Committed" || e.name === "RungFunded") return null;
    const data = plain({ ...a, block: e.blockNumber });
    if (e.name === "PlanTriggered") data.kindName = TriggerKind[Number(a.kind)];
    if (e.name === "PolicyAdvisory" || e.name === "PlanCreated") data.policyName = Policy[Number(a.policy)];
    if (e.name === "PlanSealed") {
      return { ...base, type: "PlanSealed", status: "informational", planId: a.planId,
        data: { planId: a.planId, bundleBytes: (a.bundleCiphertext.length - 2) / 2, envelopes: a.envelopes.length, envelopeBytes: a.envelopes.map((x: string) => (x.length - 2) / 2), block: e.blockNumber.toString() } };
    }
    if (e.name === "ExecutionReported") {
      const txid = String(a.txid).slice(2).toLowerCase();
      await this.watchBtc(a.planId, txid, base.ts);
      return { ...base, type: "ExecutionReported", status: "informational", planId: a.planId, data: { ...data, btcTxid: txid } };
    }
    return {
      ...base, type: e.name, status: STATUS[e.name] ?? "informational", planId: a.planId, data,
      ...(e.name === "RungBroken" ? { category: CATEGORY[Number(a.category)] } : {}),
    };
  }

  /** BtcBroadcast at the report's block time, with the real signet status; BtcConfirmed at the block time. */
  private async watchBtc(planId: Hex, txid: string, reportedAt: number) {
    if (this.seen.has(`btc:${txid}:broadcast`) || this.watched.has(txid)) return;
    const s = await fetchJson<BtcTxStatus>(`${esplora.base}/tx/${txid}/status`);
    this.push({ id: `btc:${txid}:broadcast`, ts: reportedAt, source: "btc", type: "BtcBroadcast", status: s?.confirmed ? "verified" : "pending", planId, data: { txid }, link: mempoolTx(txid), demo: false });
    if (s?.confirmed) this.confirmed(planId, txid, s);
    else this.watched.set(txid, { planId, next: Date.now() + BTC_RECHECK_MS });
  }

  private confirmed(planId: Hex, txid: string, s: BtcTxStatus) {
    this.watched.delete(txid);
    this.push({ id: `btc:${txid}:confirmed`, ts: s.block_time ?? Math.floor(Date.now() / 1000), source: "btc", type: "BtcConfirmed", status: "verified", planId, data: { txid, blockHeight: s.block_height }, link: mempoolTx(txid), demo: false });
  }

  /** Re-checks watched signet txids that are due (no timers: driven by pollOnce). */
  private async recheckBtc() {
    const now = Date.now();
    await Promise.all([...this.watched].filter(([, w]) => w.next <= now).map(async ([txid, w]) => {
      w.next = now + BTC_RECHECK_MS;
      const s = await fetchJson<BtcTxStatus>(`${esplora.base}/tx/${txid}/status`);
      if (s?.confirmed) this.confirmed(w.planId, txid, s);
    }));
  }

  /** Reads only complete new lines, by byte offset; a partial last line waits for the next round. */
  private tailDemo() {
    const path = this.demoPath;
    if (!path || !existsSync(path)) return;
    const size = statSync(path).size;
    if (size < this.demoOffset) {
      this.demoOffset = 0; // truncated or replaced
      this.demoPartial = Buffer.alloc(0);
    }
    if (size === this.demoOffset) return;
    const len = Math.min(size - this.demoOffset, DEMO_READ_MAX);
    const buf = Buffer.alloc(len);
    const fd = openSync(path, "r");
    let got = 0;
    try {
      got = readSync(fd, buf, 0, len, this.demoOffset);
    } finally {
      closeSync(fd);
    }
    this.demoOffset += got;
    const chunk = Buffer.concat([this.demoPartial, buf.subarray(0, got)]);
    const end = chunk.lastIndexOf(0x0a);
    if (end < 0) {
      this.demoPartial = chunk;
      return;
    }
    this.demoPartial = Buffer.from(chunk.subarray(end + 1));
    for (const line of chunk.subarray(0, end).toString("utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line);
        if (ev && typeof ev === "object" && typeof ev.id === "string") this.push({ ...ev, source: "demo", status: "informational", demo: true });
      } catch {}
    }
  }

  /**
   * One polling round: new chain logs since the last round, due signet re-checks and new demo
   * events. Single-flight: concurrent callers share one round; `minIntervalMs` skips a round that
   * ran too recently.
   */
  pollOnce(opts: { minIntervalMs?: number } = {}): Promise<void> {
    if (this.inflight) return this.inflight;
    if (opts.minIntervalMs && Date.now() - this.lastPollAt < opts.minIntervalMs) return Promise.resolve();
    this.inflight = (async () => {
      try {
        await this.poll();
        await this.recheckBtc();
        this.tailDemo();
      } finally {
        this.lastPollAt = Date.now();
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  private async poll() {
    const d = this.d;
    if (Date.now() - this.rungsAt > RUNGS_REFRESH_MS) await this.refreshRungs().catch(() => {});
    const head = await publicClient().getBlockNumber();
    const deployed = BigInt(d.deployedAtBlock);
    let from: bigint;
    if (this.last !== 0n) from = this.last + 1n;
    else if (this.fromBlock !== undefined) from = this.fromBlock;
    else if (this.backfillBlocks !== undefined) from = head - this.backfillBlocks > deployed ? head - this.backfillBlocks : deployed;
    else from = BigInt(process.env.CASA_EVENTS_FROM ?? d.deployedAtBlock);
    if (from > head) return;
    const logs = await getLogsParallel({ address: [d.casaPlans, ...this.rungs], fromBlock: from, toBlock: head });
    for (const l of logs) {
      const e = decodeCasaLog(l);
      if (!e) continue;
      const f = await this.toFeed(e);
      if (f) this.push(f);
    }
    this.last = head;
  }

  /** Loads the rung list and skips demo events from before this session. Idempotent. */
  init(): Promise<void> {
    if (!this.initOnce) {
      this.initOnce = (async () => {
        await this.refreshRungs();
        // The attacker file only holds events from this demo session onward.
        const path = this.demoPath;
        this.demoOffset = path && existsSync(path) && process.env.CASA_DEMO_REPLAY !== "1" ? statSync(path).size : 0;
      })();
      this.initOnce.catch(() => { this.initOnce = null; });
    }
    return this.initOnce;
  }

  /** Long-running mode (`casa serve`): polls every 3 s until stop(). */
  async start() {
    await this.init();
    this.stopped = false;
    const loop = async () => {
      try {
        await this.pollOnce();
      } catch {}
      if (!this.stopped) this.timer = setTimeout(loop, 3000);
    };
    await loop();
  }

  /** Clears every timer the hub holds. */
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
