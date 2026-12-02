// EVM windows (spec §3.6, §9.4). Opening is a hybrid-signed native message and advances the
// account's EVM nonce, so callers wait for it before sending EVM transactions.
import { closeEvmWindowMsg, fetchEvmWindow, openEvmWindowMsg } from "@qorechain/sdk";
import { evmWindowCost } from "@qorechain/evm";
import type { Hex } from "@casa/core";
import { loadConfig, type QoreConfig } from "./config.js";
import type { Identity } from "./identity.js";
import { sendNative } from "./tx.js";
import { DEFAULT_TIMEOUT_MS, timedFetch, withLock } from "./util.js";

/** Lock key shared by everything that moves an identity's EVM nonce (window opens, EVM sends). */
export const evmLockKey = (id: { cosmos: string }) => `evm:${id.cosmos}`;

export interface WindowStatus {
  found: boolean;
  live: boolean;
  remainingBlocks: bigint;
  remainingTxs: bigint;
  remainingValue: bigint;
  allowedTargets: string[];
}

export async function windowStatus(id: Identity, cfg: QoreConfig = loadConfig()): Promise<WindowStatus> {
  const w = await fetchEvmWindow({ rest: cfg.rest, address: id.cosmos, fetch: timedFetch() });
  return {
    found: w.found,
    live: w.live,
    remainingBlocks: w.remainingBlocks,
    remainingTxs: w.remainingTxs,
    remainingValue: w.remainingValue,
    allowedTargets: w.allowedTargets ?? [],
  };
}

export interface WindowPlan {
  /** Contracts the window may call. Empty = unscoped (needed for contract creation). */
  targets: Hex[];
  blocks?: bigint;
  maxTxs?: bigint;
  /** Per-tx gas limit and fee cap used to size maxValue. */
  gasPerTx?: bigint;
  maxFeePerGasWei?: bigint;
  /**
   * Total native value the window must allow on top of fees, in wei: a keeper's bond, a plan's
   * fee pool, a rung bounty. The v1.1 spec sized maxValue from fees only (SPEC_CHANGES §8).
   */
  valueWei?: bigint;
  /** Reopen when fewer blocks or txs than this remain. */
  refreshBelowBlocks?: bigint;
  refreshBelowTxs?: bigint;
}

/** Window cost of one transaction at the plan's gas and fee cap, in uqor. */
export function windowPerTxCost(p: WindowPlan): bigint {
  return evmWindowCost({ gas: p.gasPerTx ?? 3_000_000n, maxFeePerGas: p.maxFeePerGasWei ?? 250_000_000_000n });
}

/** The plan's extra value (wei) rounded up to uqor. */
export function windowValueUqor(p: WindowPlan): bigint {
  return ((p.valueWei ?? 0n) + 999_999_999_999n) / 1_000_000_000_000n;
}

export function windowMaxValue(p: WindowPlan): bigint {
  const maxTxs = p.maxTxs ?? 50n;
  return windowPerTxCost(p) * maxTxs + windowValueUqor(p);
}

function coversTargets(w: WindowStatus, targets: Hex[]): boolean {
  if (targets.length === 0) return w.allowedTargets.length === 0;
  const have = new Set(w.allowedTargets.map((t) => t.toLowerCase()));
  return targets.every((t) => have.has(t.toLowerCase()));
}

/**
 * Whether a window can carry the next transaction of plan `p` as it is: live, enough blocks and
 * txs left, scoped to the targets, and enough value left for the plan's value plus one tx's cost.
 */
export function windowIsSufficient(current: WindowStatus, p: WindowPlan): boolean {
  return (
    current.live &&
    current.remainingBlocks >= (p.refreshBelowBlocks ?? 1500n) &&
    current.remainingTxs >= (p.refreshBelowTxs ?? 5n) &&
    current.remainingValue >= windowValueUqor(p) + windowPerTxCost(p) &&
    coversTargets(current, p.targets)
  );
}

/**
 * Opens (or replaces) the window when it is missing, nearly spent (blocks, txs or value), or
 * scoped differently. Serialized with sendEvm for the same identity (both move the EVM nonce).
 */
export async function ensureWindow(
  id: Identity,
  p: WindowPlan,
  cfg: QoreConfig = loadConfig(),
): Promise<{ opened: boolean; txHash?: string; status: WindowStatus }> {
  return withLock(evmLockKey(id), () => ensureWindowUnlocked(id, p, cfg));
}

/** ensureWindow for a caller that already holds evmLockKey(id) (sendEvm). */
export async function ensureWindowUnlocked(
  id: Identity,
  p: WindowPlan,
  cfg: QoreConfig = loadConfig(),
): Promise<{ opened: boolean; txHash?: string; status: WindowStatus }> {
  const current = await windowStatus(id, cfg);
  if (windowIsSufficient(current, p)) return { opened: false, status: current };
  const msg = openEvmWindowMsg({
    sender: id.cosmos,
    blocks: p.blocks ?? 17_280n,
    maxTxs: p.maxTxs ?? 50n,
    maxValue: windowMaxValue(p),
    ...(p.targets.length ? { allowedTargets: p.targets } : {}),
  });
  const res = await sendNative(id, [msg], { mode: "hybrid", cfg });
  return { opened: true, txHash: res.txHash, status: await windowStatus(id, cfg) };
}

/** Closes the account's window (spec §6.8 step 3: close the deployer's unscoped window). */
export async function closeWindow(id: Identity, cfg: QoreConfig = loadConfig()): Promise<string | null> {
  return withLock(evmLockKey(id), async () => {
    const w = await windowStatus(id, cfg);
    if (!w.found || !w.live) return null;
    return (await sendNative(id, [closeEvmWindowMsg(id.cosmos)], { mode: "hybrid", cfg })).txHash;
  });
}

/**
 * Waits until the chain is at least `blocks` past the current height (window opening advances the
 * nonce). Each request times out after 10 s; the whole wait gives up after `timeoutMs`.
 */
export async function waitBlocks(blocks: number, cfg: QoreConfig = loadConfig(), timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const height = async () => {
    const r = await fetch(`${cfg.rest}/cosmos/base/tendermint/v1beta1/blocks/latest`, { signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS) });
    if (!r.ok) throw new Error(`latest block lookup failed: HTTP ${r.status}`);
    return Number(((await r.json()) as any).block.header.height);
  };
  const safeHeight = async () => {
    try {
      return await height();
    } catch (err) {
      if (Date.now() >= deadline) throw err;
      return -1;
    }
  };
  let start = await safeHeight();
  while (start < 0) {
    await new Promise((r) => setTimeout(r, 1000));
    start = await safeHeight();
  }
  const target = start + blocks;
  for (;;) {
    if ((await safeHeight()) >= target) return;
    if (Date.now() >= deadline) throw new Error(`waitBlocks: chain did not advance ${blocks} block(s) within ${Math.round(timeoutMs / 1000)} s`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** Window status for any address (no keys needed). */
export async function windowStatusOf(cosmos: string, cfg: QoreConfig = loadConfig()): Promise<WindowStatus> {
  return windowStatus({ cosmos } as Identity, cfg);
}
