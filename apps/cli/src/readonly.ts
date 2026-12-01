// Public read-only preview of `casa serve` (for the hosted dashboard). It holds NO keys: every
// value comes from public chain data, Esplora, and a baked config of public addresses and keeper
// cards. Every write route answers 403 READ_ONLY: signing only ever happens in the local CLI.
import type { IncomingMessage, ServerResponse } from "node:http";
import { formatEther, stringToHex, type Hex } from "viem";
import { PlanState, casaKeepersAbi, casaPlansAbi, coalmineRegistryAbi, coalmineRungAbi, type Deployments } from "@casa/core";
import { checkHarbor, scanAddress } from "@casa/btc";
import {
  balanceUqor,
  cosmosOf,
  eventTopic,
  fmtQor,
  getLogsChunked,
  getPlan,
  loadConfig,
  postedShares,
  pqcStatusOf,
  publicClient,
  verifyKeeperCard,
  windowStatusOf,
  decodeCasaLog,
} from "@casa/qore";
import type { RecipientCard } from "@qorechain/qoreseal";
import { EventHub } from "./events.js";

export interface PreviewConfig {
  deployments: Deployments;
  cards: Record<string, RecipientCard>;
  owner: { evm: Hex; cosmos: string };
  signet: { source: string; harbor: string };
}

const esplora = { base: process.env.ESPLORA_URL ?? "https://mempool.space/signet/api" };
const explorer = loadConfig().explorer;
const json = (res: ServerResponse, status: number, body: unknown, maxAge = 0) => {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": maxAge ? `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 4}` : "no-store",
  });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
};
const readOnly = (res: ServerResponse) =>
  json(res, 403, { error: { code: "READ_ONLY", message: "This is a public read-only preview. Signing happens only in the local casa CLI, where the keys live.", detail: {} } });

/** Small in-memory cache per function instance. */
const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const v = await fn();
  cache.set(key, { at: Date.now(), v });
  return v;
}

export function createReadOnlyHandler(cfg: PreviewConfig) {
  const d = cfg.deployments;
  const pub = publicClient();

  const identity = () => cached("identity", 15_000, async () => {
    const [bal, pq, win] = await Promise.all([
      balanceUqor(cfg.owner.cosmos).catch(() => 0n),
      pqcStatusOf(cfg.owner.cosmos).catch(() => ({ registered: false })),
      windowStatusOf(cfg.owner.cosmos).catch(() => null),
    ]);
    return {
      role: "owner", name: "main", cosmos: cfg.owner.cosmos, evm: cfg.owner.evm, balance: fmtQor(bal),
      pqc: { registered: pq.registered, matches: pq.registered }, window: win,
      signetSource: cfg.signet.source, signetHarbor: cfg.signet.harbor, readOnly: true,
    };
  });

  const keepers = () => cached("keepers", 30_000, async () => {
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

  const coalmine = () => cached("coalmine", 20_000, async () => {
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
  const plans = () => cached("plans", 30_000, async () => {
    const head = await pub.getBlockNumber();
    const ownerTopic = `0x${cfg.owner.evm.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
    const logs = await getLogsChunked({ address: d.casaPlans, fromBlock: BigInt(d.deployedAtBlock), toBlock: head, topics: [eventTopic("PlanCreated"), null, ownerTopic] });
    return logs.map(decodeCasaLog).filter((e) => e?.name === "PlanCreated").map((e) => ({
      planId: e!.args.planId as Hex, block: e!.blockNumber.toString(), createdAt: "",
      policy: ["MONITOR", "REQUIRE_APPROVAL", "PRE_AUTHORIZED"][Number(e!.args.policy)], triggers: triggerNames(Number(e!.args.triggers)),
      demo: Number(e!.args.policy) === 2,
    })).reverse();
  });

  const planView = (planId: Hex) => cached(`plan:${planId}`, 5_000, async () => {
    const pl = await getPlan(d, planId);
    if (pl.state === PlanState.NONE) return null;
    const known = (await plans()).find((p) => p.planId.toLowerCase() === planId.toLowerCase());
    const posted = await postedShares(d, planId, known ? BigInt(known.block) : BigInt(d.deployedAtBlock));
    const names = Object.fromEntries(Object.entries(cfg.cards).map(([n, c]) => [c.address.toLowerCase(), n]));
    const keeperRows = await Promise.all(pl.keepers.map(async (k, i) => {
      const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [k] });
      return {
        idx: i, name: names[cosmosOf(k).toLowerCase()] ?? null, address: k, acked: null, posted: posted.has(i),
        leaked: ((pl.leakedBitmap >> BigInt(i)) & 1n) === 1n, bond: formatEther(info.bond), active: info.active, link: `${explorer}/address/${k}`,
      };
    }));
    return {
      planId, owner: pl.owner, state: pl.stateName, policy: pl.policyName, triggers: pl.triggers, threshold: pl.threshold, n: pl.n,
      keepers: keeperRows, sharesPosted: pl.sharesPosted, releaseNotBefore: pl.releaseNotBefore.toString(), triggerKind: pl.triggerKind,
      lastHeartbeat: Number(pl.lastHeartbeat), heartbeatPeriod: Number(pl.heartbeatPeriod), nonce: pl.nonce.toString(),
      feePool: formatEther(pl.feesHeld), feePerShare: formatEther(pl.feePerShare), rung: pl.rung, rungId: pl.rungId.toString(),
      outputs: [], harbor: pl.owner.toLowerCase() === cfg.owner.evm.toLowerCase() ? cfg.signet.harbor : null, source: null,
      outputsCommitment: pl.outputsCommitment, bundleHash: pl.bundleHash, execution: { txid: null, confirmations: 0 },
      demo: pl.policy === 2, link: null, readOnly: true,
    };
  });

  async function events(req: IncomingMessage, res: ServerResponse) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write("retry: 2000\n\n");
    const head = await pub.getBlockNumber();
    const from = head - 20_000n > BigInt(d.deployedAtBlock) ? head - 20_000n : BigInt(d.deployedAtBlock);
    const hub = new EventHub({ d, fromBlock: from, demoPath: null });
    const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    hub.subscribe(send);
    let open = true;
    req.on("close", () => { open = false; });
    try {
      await hub.init();
      await hub.pollOnce();
      const until = Date.now() + 25_000;
      while (open && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 3000));
        await hub.pollOnce().catch(() => {});
      }
    } catch {}
    res.end(); // EventSource reconnects and dedupes by id
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    try {
      if (req.method !== "GET" && req.method !== "HEAD") return readOnly(res);
      if (path === "/api/mode") return json(res, 200, { readOnly: true }, 60);
      if (path === "/api/identity") return json(res, 200, await identity());
      if (path === "/api/exposure") return json(res, 200, await scanAddress(url.searchParams.get("address") ?? cfg.signet.source, esplora));
      if (path === "/api/harbor") return json(res, 200, { harbor: cfg.signet.harbor, ...(await checkHarbor(cfg.signet.harbor, [cfg.signet.source], esplora)) });
      if (path === "/api/keepers") return json(res, 200, await keepers());
      if (path === "/api/coalmine") return json(res, 200, await coalmine());
      if (path === "/api/plans") return json(res, 200, await plans());
      if (path === "/api/events") return events(req, res);
      const m = /^\/api\/plans\/(0x[0-9a-fA-F]{64})(?:\/(message))?$/.exec(path);
      if (m) {
        const planId = m[1] as Hex;
        if (m[2] === "message") {
          const a = (url.searchParams.get("action") ?? "panic").toUpperCase();
          if (!["PANIC", "APPROVE", "CANCEL", "HEARTBEAT"].includes(a)) return json(res, 400, { error: { code: "BAD_REQUEST", message: "bad action", detail: {} } });
          const messageHex = await pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "ownerMessageFor", args: [stringToHex(a), planId] });
          return json(res, 200, { action: a.toLowerCase(), messageHex, signatureBytes: 4627, readOnly: true });
        }
        const v = await planView(planId);
        return v ? json(res, 200, v) : json(res, 404, { error: { code: "BAD_REQUEST", message: "unknown plan", detail: {} } });
      }
      return json(res, 404, { error: { code: "BAD_REQUEST", message: `no route ${path}`, detail: {} } });
    } catch (err) {
      return json(res, 502, { error: { code: "UPSTREAM", message: String((err as Error)?.message ?? err).slice(0, 300), detail: {} } });
    }
  };
}

function triggerNames(mask: number): string[] {
  return [["PANIC", 1], ["HEARTBEAT", 2], ["RUNG", 4]].filter(([, b]) => (mask & (b as number)) !== 0).map(([n]) => n as string);
}
