// Read side of CasaPlans / CoalmineRung shared by the owner CLI and the keeper daemon.
import { readFileSync } from "node:fs";
import { decodeEventLog, toEventSelector, type Hex, type Log } from "viem";
import {
  casaPlansAbi,
  coalmineRungAbi,
  parseDeployments,
  PlanState,
  Policy,
  TriggerKind,
  triggerNames,
  type Deployments,
} from "@casa/core";
import { publicClient } from "./evm.js";
import { loadConfig, type QoreConfig } from "./config.js";
import { jitteredBackoffMs, sleep } from "./util.js";

export function loadDeploymentsFile(path = loadConfig().deployments): Deployments {
  return parseDeployments(JSON.parse(readFileSync(path, "utf8")));
}

export interface PlanView {
  planId: Hex;
  owner: Hex;
  state: PlanState;
  stateName: string;
  policy: Policy;
  policyName: string;
  triggerKind: TriggerKind;
  triggers: string[];
  threshold: number;
  n: number;
  sharesPosted: number;
  advised: boolean;
  createdAt: bigint;
  heartbeatPeriod: bigint;
  lastHeartbeat: bigint;
  triggeredAtBlock: bigint;
  releaseNotBefore: bigint;
  rung: Hex;
  rungId: bigint;
  nonce: bigint;
  feePerShare: bigint;
  feesHeld: bigint;
  postedBitmap: bigint;
  leakedBitmap: bigint;
  bundleHash: Hex;
  outputsCommitment: Hex;
  keepers: Hex[];
  shareCommitments: Hex[];
}

export async function getPlan(d: Deployments, planId: Hex, cfg: QoreConfig = loadConfig()): Promise<PlanView> {
  const p = (await publicClient(cfg).readContract({
    address: d.casaPlans, abi: casaPlansAbi, functionName: "getPlan", args: [planId],
  })) as Record<string, any>;
  return {
    ...(p as object),
    planId,
    stateName: PlanState[p.state]!,
    policyName: Policy[p.policy]!,
    triggers: triggerNames(Number(p.triggers)),
  } as PlanView;
}

export const isTerminal = (s: PlanState) =>
  s === PlanState.RELEASED || s === PlanState.CANCELLED || s === PlanState.COMPROMISED;

/** getLogs in ≤5,000-block chunks (the public RPC refuses ranges over 10,000). */
export async function getLogsChunked(
  opts: { address: Hex | Hex[]; fromBlock: bigint; toBlock: bigint; topics?: (Hex | null)[]; sleep?: (ms: number) => Promise<void> },
  cfg: QoreConfig = loadConfig(),
): Promise<Log[]> {
  const pub = publicClient(cfg);
  const out: Log[] = [];
  // The public RPC sometimes times out on a 5,000-block range: retry with backoff, then split the
  // range in half.
  const fetchRange = async (from: bigint, to: bigint, depth = 0): Promise<Log[]> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return (await pub.request({
          method: "eth_getLogs",
          params: [{ address: opts.address, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: opts.topics as never }],
        })) as unknown as Log[];
      } catch (err) {
        if (attempt === 1 && (depth >= 4 || to <= from)) throw err;
        await (opts.sleep ?? sleep)(jitteredBackoffMs(attempt + depth, 500, 8_000));
      }
    }
    const mid = from + (to - from) / 2n;
    return [...(await fetchRange(from, mid, depth + 1)), ...(await fetchRange(mid + 1n, to, depth + 1))];
  };
  for (let from = opts.fromBlock; from <= opts.toBlock; from += 5000n) {
    const to = from + 4999n < opts.toBlock ? from + 4999n : opts.toBlock;
    out.push(...(await fetchRange(from, to)));
  }
  return out;
}

export type CasaEvent = {
  name: string;
  args: Record<string, any>;
  address: Hex;
  blockNumber: bigint;
  txHash: Hex;
  logIndex: number;
};

/** Decodes CasaPlans and CoalmineRung logs; ignores anything else. */
export function decodeCasaLog(log: Log): CasaEvent | null {
  for (const abi of [casaPlansAbi, coalmineRungAbi]) {
    try {
      const e = decodeEventLog({ abi, data: log.data, topics: log.topics as never }) as { eventName: string; args: Record<string, any> };
      return {
        name: e.eventName,
        args: e.args,
        address: log.address as Hex,
        blockNumber: BigInt(log.blockNumber as unknown as string),
        txHash: log.transactionHash as Hex,
        logIndex: Number(log.logIndex as unknown as string),
      };
    } catch {}
  }
  return null;
}

const planTopic = (planId: Hex) => planId.toLowerCase() as Hex;

/** The PlanSealed event of a plan: the bundle ciphertext and the envelopes, in keeper order. */
export async function planSealed(
  d: Deployments,
  planId: Hex,
  cfg: QoreConfig = loadConfig(),
  fromBlock: bigint = BigInt(d.deployedAtBlock),
): Promise<{ bundleCiphertext: Hex; envelopes: Hex[]; blockNumber: bigint }> {
  const pub = publicClient(cfg);
  const head = await pub.getBlockNumber();
  const logs = await getLogsChunked({ address: d.casaPlans, fromBlock, toBlock: head, topics: [eventTopic("PlanSealed"), planTopic(planId)] }, cfg);
  const e = logs.map(decodeCasaLog).find((x) => x?.name === "PlanSealed");
  if (!e) throw new Error(`no PlanSealed event for ${planId}`);
  return { bundleCiphertext: e.args.bundleCiphertext, envelopes: e.args.envelopes, blockNumber: e.blockNumber };
}

/** Shares posted on chain for a plan, by keeper index. */
export async function postedShares(d: Deployments, planId: Hex, fromBlock: bigint, cfg: QoreConfig = loadConfig()): Promise<Map<number, Hex>> {
  const head = await publicClient(cfg).getBlockNumber();
  const logs = await getLogsChunked({ address: d.casaPlans, fromBlock, toBlock: head, topics: [eventTopic("SharePosted"), planTopic(planId)] }, cfg);
  const m = new Map<number, Hex>();
  for (const l of logs) {
    const e = decodeCasaLog(l);
    if (e?.name === "SharePosted") m.set(Number(e.args.idx), e.args.share);
  }
  return m;
}

export function eventTopic(name: string): Hex {
  const item = (casaPlansAbi as readonly any[]).find((x) => x.type === "event" && x.name === name);
  if (!item) throw new Error(`no event ${name}`);
  return toEventSelector(item);
}
