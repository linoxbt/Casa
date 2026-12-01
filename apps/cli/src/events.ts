// Merged live feed for the dashboard (spec §10.2 GET /api/events, App. D): CasaPlans and Coalmine
// logs, signet status of executed plans, and demo-attacker events. Each event has a stable id
// (source:txHash:logIndex) so clients can dedupe.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import { Policy, TriggerKind, coalmineRegistryAbi, type Deployments } from "@casa/core";
import { decodeCasaLog, getLogsChunked, loadConfig, publicClient, repoRoot, type CasaEvent } from "@casa/qore";
import { esplora, mempoolTx } from "./owner.js";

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

const plain = (o: Record<string, unknown>) =>
  JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) as Record<string, unknown>;

export class EventHub {
  private events: FeedEvent[] = [];
  private seen = new Set<string>();
  private listeners = new Set<(e: FeedEvent) => void>();
  private last = 0n;
  private rungs: Hex[] = [];
  private blockTs = new Map<bigint, number>();
  private demoOffset = 0;
  private watched = new Set<string>();
  private cfg = loadConfig();
  private d: Deployments;
  private fromBlock?: bigint;
  private demoPath: string | null;

  /** `demoPath` null disables demo events; `fromBlock` limits the backfill (default: the deploy block). */
  constructor(opts: { d: Deployments; fromBlock?: bigint; demoPath?: string | null }) {
    this.d = opts.d;
    this.fromBlock = opts.fromBlock;
    this.demoPath = opts.demoPath === undefined ? join(repoRoot(), "state", "demo-events.jsonl") : opts.demoPath;
  }

  subscribe(fn: (e: FeedEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  backlog(): FeedEvent[] {
    return [...this.events];
  }

  private push(e: FeedEvent) {
    if (this.seen.has(e.id)) return;
    this.seen.add(e.id);
    this.events.push(e);
    if (this.events.length > 1000) this.events.shift();
    for (const l of this.listeners) l(e);
  }

  private async ts(block: bigint): Promise<number> {
    if (!this.blockTs.has(block)) {
      const b = await publicClient().getBlock({ blockNumber: block }).catch(() => null);
      this.blockTs.set(block, b ? Number(b.timestamp) : Math.floor(Date.now() / 1000));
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
      const txid = String(a.txid).slice(2);
      this.watchBtc(a.planId, txid);
      return { ...base, type: "ExecutionReported", status: "informational", planId: a.planId, data: { ...data, btcTxid: txid } };
    }
    return {
      ...base, type: e.name, status: STATUS[e.name] ?? "informational", planId: a.planId, data,
      ...(e.name === "RungBroken" ? { category: CATEGORY[Number(a.category)] } : {}),
    };
  }

  private watchBtc(planId: Hex, txid: string) {
    if (this.watched.has(txid)) return;
    this.watched.add(txid);
    this.push({ id: `btc:${txid}:broadcast`, ts: Math.floor(Date.now() / 1000), source: "btc", type: "BtcBroadcast", status: "pending", planId, data: { txid }, link: mempoolTx(txid), demo: false });
    const poll = async () => {
      const s = await fetch(`${esplora.base}/tx/${txid}/status`).then((r) => r.json()).catch(() => null);
      if (s?.confirmed) {
        this.push({ id: `btc:${txid}:confirmed`, ts: s.block_time ?? Math.floor(Date.now() / 1000), source: "btc", type: "BtcConfirmed", status: "verified", planId, data: { txid, blockHeight: s.block_height }, link: mempoolTx(txid), demo: false });
      } else setTimeout(poll, 30_000);
    };
    poll();
  }

  private tailDemo() {
    const path = this.demoPath;
    if (!path || !existsSync(path)) return;
    const size = statSync(path).size;
    if (size < this.demoOffset) this.demoOffset = 0;
    if (size === this.demoOffset) return;
    const text = readFileSync(path, "utf8").slice(this.demoOffset);
    this.demoOffset = size;
    for (const line of text.split("\n").filter(Boolean)) {
      try {
        const ev = JSON.parse(line);
        this.push({ ...ev, source: "demo", status: "informational", demo: true });
      } catch {}
    }
  }

  /** One polling round: new chain logs since the last round, plus new demo events. */
  async pollOnce() {
    await this.poll();
    this.tailDemo();
  }

  private async poll() {
    const d = this.d;
    const head = await publicClient().getBlockNumber();
    const from = this.last === 0n ? (this.fromBlock ?? BigInt(process.env.CASA_EVENTS_FROM ?? d.deployedAtBlock)) : this.last + 1n;
    if (from > head) return;
    const logs = await getLogsChunked({ address: [d.casaPlans, ...this.rungs], fromBlock: from, toBlock: head });
    for (const l of logs) {
      const e = decodeCasaLog(l);
      if (!e) continue;
      const f = await this.toFeed(e);
      if (f) this.push(f);
    }
    this.last = head;
  }

  async init() {
    await this.refreshRungs();
    // The attacker file only holds events from this demo session onward.
    const path = this.demoPath;
    this.demoOffset = path && existsSync(path) && process.env.CASA_DEMO_REPLAY !== "1" ? statSync(path).size : 0;
  }

  async start() {
    await this.init();
    const loop = async () => {
      try {
        await this.pollOnce();
      } catch {}
      setTimeout(loop, 3000);
    };
    await loop();
    setInterval(() => this.refreshRungs().catch(() => {}), 60_000);
  }
}
