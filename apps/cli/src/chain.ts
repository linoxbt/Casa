// Public chain reads shared by `casa serve` (owner.ts) and the read-only preview: the locally built
// owner message, a plan's creation block, its ExecutionReported logs, and (once RELEASED, when K is
// public) the bundle's real outputs. No keys are used here.
import { bytesToHex, type Hex, type Log } from "viem";
import {
  QORE_EVM_CHAIN_ID,
  bundleHashOf,
  combineShares,
  hexToBytesStrict,
  openBundle,
  outputsCommitment,
  ownerMessage,
  type Deployments,
  type OwnerAction,
} from "@casa/core";
import { decodeCasaLog, eventTopic, getLogsChunked, publicClient, type CasaEvent, type PlanView } from "@casa/qore";
import { fromHex, scriptToAddress } from "@casa/btc";
import { AppError } from "./errors.js";

export const ACTIONS = { heartbeat: "HEARTBEAT", panic: "PANIC", approve: "APPROVE", cancel: "CANCEL" } as const satisfies Record<string, OwnerAction>;
export type ActionName = keyof typeof ACTIONS;
export const isActionName = (a: string): a is ActionName => Object.hasOwn(ACTIONS, a);

/** abi.encodePacked("CASA:v1:", action, chainid, verifier = CasaPlans, id = planId, nonce), built locally. */
export function buildOwnerMessage(action: ActionName, planId: Hex, nonce: bigint, casaPlans: Hex, chainId: bigint = QORE_EVM_CHAIN_ID): Hex {
  return ownerMessage({ action: ACTIONS[action], chainId, verifier: casaPlans, id: planId, nonce });
}

/** Refuses to sign when the client was shown different bytes than the ones about to be signed. */
export function assertSameMessage(shown: Hex | undefined, current: Hex): void {
  if (shown !== undefined && shown.toLowerCase() !== current.toLowerCase()) {
    throw new AppError("MESSAGE_CHANGED", "the message to sign changed since it was shown (the plan's nonce moved); review the new message and confirm again", {
      shown, current,
    });
  }
}

/** Refuses deployments that aren't for qorechain-diana's EVM (chain id 9800). */
export function assertTestnet(d: Deployments) {
  if (BigInt(d.evmChainId) !== QORE_EVM_CHAIN_ID) throw new Error(`deployments are for EVM chain ${d.evmChainId}, not ${QORE_EVM_CHAIN_ID}`);
}

// ---------------- log scans ----------------

const CHUNK = 5_000n;

/** getLogs over [fromBlock, toBlock] in 5,000-block chunks, `concurrency` chunks at a time, in block order. */
export async function getLogsParallel(
  opts: { address: Hex | Hex[]; fromBlock: bigint; toBlock: bigint; topics?: (Hex | Hex[] | null)[] },
  concurrency = 6,
): Promise<Log[]> {
  const ranges: [bigint, bigint][] = [];
  for (let f = opts.fromBlock; f <= opts.toBlock; f += CHUNK) ranges.push([f, f + CHUNK - 1n < opts.toBlock ? f + CHUNK - 1n : opts.toBlock]);
  const results: Log[][] = new Array(ranges.length);
  let next = 0;
  const worker = async () => {
    while (next < ranges.length) {
      const i = next++;
      const [fromBlock, toBlock] = ranges[i]!;
      results[i] = await getLogsChunked({ address: opts.address, fromBlock, toBlock, topics: opts.topics as never });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, ranges.length) }, worker));
  return results.flat();
}

const creationBlocks = new Map<string, bigint>();

/**
 * The first block whose timestamp is ≥ `ts` (binary search over block headers, about 17 reads
 * whatever the range). A plan's PlanCreated log is in the first block with its createdAt timestamp.
 */
export async function firstBlockAtOrAfter(ts: bigint, lo: bigint, hi: bigint): Promise<bigint> {
  const pub = publicClient();
  const at = async (n: bigint) => (await pub.getBlock({ blockNumber: n })).timestamp;
  if ((await at(hi)) < ts) return hi;
  while (lo < hi) {
    const mid = lo + (hi - lo) / 2n;
    if ((await at(mid)) < ts) lo = mid + 1n;
    else hi = mid;
  }
  return lo;
}

/**
 * The block of a plan's PlanCreated log. `hint` (a local record's block or an indexed log) wins;
 * else `createdAt` (the plan's block timestamp) is located by binary search; else a log scan by
 * the planId topic. Cached.
 */
export async function planCreationBlock(d: Deployments, planId: Hex, hint?: bigint | string | null, createdAt?: bigint): Promise<bigint> {
  const key = planId.toLowerCase();
  if (hint !== undefined && hint !== null && `${hint}` !== "") {
    creationBlocks.set(key, BigInt(hint));
    return BigInt(hint);
  }
  const known = creationBlocks.get(key);
  if (known !== undefined) return known;
  const deployed = BigInt(d.deployedAtBlock);
  const head = await publicClient().getBlockNumber();
  if (createdAt !== undefined && createdAt > 0n) {
    const b = await firstBlockAtOrAfter(createdAt, deployed, head);
    creationBlocks.set(key, b);
    return b;
  }
  const logs = await getLogsParallel({ address: d.casaPlans, fromBlock: deployed, toBlock: head, topics: [eventTopic("PlanCreated"), key as Hex] });
  const e = logs.map(decodeCasaLog).find((x) => x?.name === "PlanCreated");
  if (!e) return deployed; // not cached: a pending plan may appear later
  creationBlocks.set(key, e.blockNumber);
  return e.blockNumber;
}

const PLAN_EVENTS = ["PlanSealed", "SharePosted", "ExecutionReported"] as const;
interface PlanEvents { cursor: bigint; events: CasaEvent[]; inflight: Promise<void> | null }
const planEventCache = new Map<string, PlanEvents>();
const PLAN_EVENT_CACHE_MAX = 200;

/**
 * PlanSealed, SharePosted and ExecutionReported logs of one plan, from its creation block, in one
 * scan (topic0 is an OR). Kept per plan with an incremental cursor, so later calls only read new blocks.
 */
export async function planEvents(d: Deployments, planId: Hex, fromBlock: bigint): Promise<CasaEvent[]> {
  const key = `${d.casaPlans.toLowerCase()}:${planId.toLowerCase()}`;
  let st = planEventCache.get(key);
  if (!st) {
    st = { cursor: fromBlock - 1n, events: [], inflight: null };
    planEventCache.set(key, st);
    while (planEventCache.size > PLAN_EVENT_CACHE_MAX) planEventCache.delete(planEventCache.keys().next().value!);
  }
  const state = st;
  if (!state.inflight) {
    state.inflight = (async () => {
      const head = await publicClient().getBlockNumber();
      if (state.cursor >= head) return;
      const logs = await getLogsParallel({
        address: d.casaPlans, fromBlock: state.cursor + 1n, toBlock: head,
        topics: [PLAN_EVENTS.map((n) => eventTopic(n)), planId.toLowerCase() as Hex],
      });
      for (const l of logs) {
        const e = decodeCasaLog(l);
        if (e && (PLAN_EVENTS as readonly string[]).includes(e.name)) state.events.push(e);
      }
      state.cursor = head;
    })().finally(() => { state.inflight = null; });
  }
  await state.inflight;
  return [...state.events];
}

export function postedFrom(events: CasaEvent[]): Map<number, Hex> {
  const m = new Map<number, Hex>();
  for (const e of events) if (e.name === "SharePosted") m.set(Number(e.args.idx), e.args.share);
  return m;
}

export interface ExecutionReport {
  txid: string;
  reporter: Hex;
  chain: string;
  block: bigint;
  qoreTx: Hex;
}

/** ExecutionReported logs of a plan, oldest first. The txid is the Bitcoin txid as displayed. */
export function executionReportsFrom(events: CasaEvent[]): ExecutionReport[] {
  return events
    .filter((e) => e.name === "ExecutionReported")
    .map((e) => ({ txid: String(e.args.txid).slice(2).toLowerCase(), reporter: e.args.reporter as Hex, chain: String(e.args.chain), block: e.blockNumber, qoreTx: e.txHash }));
}

export interface ReleasedBundle {
  outputs: { value: string; address: string }[];
  harbor: string;
}

/**
 * After RELEASED, threshold shares are public in SharePosted logs, so K and the bundle are public.
 * Rebuilds the bundle and checks it against the on-chain bundleHash and outputsCommitment before
 * returning its outputs. Returns null before release or when a check fails.
 */
export async function releasedBundle(pl: PlanView, events: CasaEvent[]): Promise<ReleasedBundle | null> {
  if (pl.stateName !== "RELEASED") return null;
  const sealed = events.find((e) => e.name === "PlanSealed");
  const posted = postedFrom(events);
  if (!sealed || posted.size < pl.threshold) return null;
  const ct = hexToBytesStrict(sealed.args.bundleCiphertext);
  if (bundleHashOf(ct).toLowerCase() !== pl.bundleHash.toLowerCase()) return null;
  const key = await combineShares([...posted.values()].slice(0, pl.threshold).map((s) => hexToBytesStrict(s)));
  try {
    const b = openBundle(ct, key, pl.planId);
    if (outputsCommitment(b.btc.outputs).toLowerCase() !== pl.outputsCommitment.toLowerCase()) return null;
    return {
      outputs: b.btc.outputs.map((o) => ({ value: o.value.toString(), address: scriptToAddress(fromHex(o.script)) ?? bytesToHex(fromHex(o.script)) })),
      harbor: b.btc.harbor,
    };
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}
