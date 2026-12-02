// EVM-lane access to the Casa contracts (App. C.2 casaClients). Every write goes through the
// account's EVM window: a refusal classified as no-window/exhausted reopens it and retries once,
// no-pqc-key stops (spec §9.4).
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  type Abi,
  type Chain,
  type PublicClient,
  type Transport,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { classifyEvmWindowRejection } from "@qorechain/sdk";
import type { Deployments } from "@casa/core";
import { loadConfig, type QoreConfig } from "./config.js";
import type { Identity } from "./identity.js";
import { ensureWindowUnlocked, evmLockKey, waitBlocks, type WindowPlan } from "./window.js";
import { sleep, withLock } from "./util.js";

export function qorechainTestnet(cfg: QoreConfig = loadConfig()): Chain {
  return defineChain({
    id: cfg.evmChainId,
    name: "QoreChain testnet (qorechain-diana)",
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [cfg.evmRpc], webSocket: [cfg.evmWs] } },
    blockExplorers: { default: { name: "QoreChain explorer", url: cfg.explorer } },
  });
}

export function publicClient(cfg: QoreConfig = loadConfig()): PublicClient<Transport, Chain> {
  return createPublicClient({ chain: qorechainTestnet(cfg), transport: http(cfg.evmRpc, { retryCount: 3, timeout: 10_000 }) });
}

export class PqcKeyMissingError extends Error {}

export interface EvmWrite<TAbi extends Abi, F extends ContractFunctionName<TAbi, "nonpayable" | "payable">> {
  address: Hex;
  abi: TAbi;
  functionName: F;
  args?: ContractFunctionArgs<TAbi, "nonpayable" | "payable", F>;
  value?: bigint;
  gas?: bigint;
}

/** The node refused a nonce that another transaction already used (a race on the same account). */
export function isNonceError(err: unknown): boolean {
  const parts: string[] = [];
  let e: any = err;
  for (let i = 0; e && i < 8; i++, e = e.cause) parts.push(String(e.shortMessage ?? ""), String(e.details ?? ""), String(e.name ?? ""), String(e.message ?? ""));
  const m = parts.join(" ");
  return /nonce too low|nonce has already been used|invalid nonce|NonceTooLowError|replacement transaction underpriced/i.test(m);
}

/**
 * Sends a contract write from `id`. Before sending, makes sure the window is live and scoped to
 * `window.targets` (value-aware sizing). On a window refusal, reopens and retries once; on a nonce
 * race, re-reads the nonce and retries once. Writes from one identity are serialized with each
 * other and with ensureWindow (both move the EVM nonce).
 */
export async function sendEvm<TAbi extends Abi, F extends ContractFunctionName<TAbi, "nonpayable" | "payable">>(
  id: Identity,
  w: EvmWrite<TAbi, F>,
  window: WindowPlan,
  cfg: QoreConfig = loadConfig(),
): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
  const chain = qorechainTestnet(cfg);
  const pub = publicClient(cfg);
  const wallet = createWalletClient({ chain, transport: http(cfg.evmRpc, { timeout: 10_000 }), account: privateKeyToAccount(id.account.privateKey as Hex) });

  return withLock(evmLockKey(id), async () => {
    const opened = await ensureWindowUnlocked(id, window, cfg);
    if (opened.opened) await waitBlocks(2, cfg); // opening advanced the nonce

    let windowRetried = false;
    let nonceRetried = false;
    for (;;) {
      try {
        const { request } = await pub.simulateContract({
          account: wallet.account,
          address: w.address,
          abi: w.abi,
          functionName: w.functionName,
          args: w.args,
          value: w.value,
          gas: w.gas,
        } as never);
        // Gas headroom: an exact estimate can run out when another transaction lands first and changes
        // the path (e.g. a keeper's share becomes the threshold-th one and also releases the plan).
        const gas = w.gas ?? gasWithHeadroom(await pub.estimateContractGas({
          account: wallet.account, address: w.address, abi: w.abi, functionName: w.functionName, args: w.args, value: w.value,
        } as never), window.gasPerTx ?? 3_000_000n);
        const nonce = await pub.getTransactionCount({ address: wallet.account.address, blockTag: "pending" });
        const hash = await wallet.writeContract({ ...(request as object), gas, nonce } as never);
        const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
        if (receipt.status !== "success") throw new Error(`${String(w.functionName)} reverted in ${hash}`);
        return { hash, receipt };
      } catch (err) {
        const kind = classifyEvmWindowRejection(err);
        if (kind === "no-pqc-key") throw new PqcKeyMissingError(`${id.cosmos} has no registered ML-DSA-87 key`);
        if ((kind === "no-window" || kind === "exhausted") && !windowRetried) {
          windowRetried = true;
          await ensureWindowUnlocked(id, { ...window, refreshBelowBlocks: 1n << 62n }, cfg); // force a reopen
          await waitBlocks(2, cfg);
          continue;
        }
        if (isNonceError(err) && !nonceRetried) {
          nonceRetried = true;
          await sleep(1500); // let the competing transaction reach the pending pool, then re-read
          continue;
        }
        throw err;
      }
    }
  });
}

export class GasCapError extends Error {}

/**
 * 1.5 × the estimate plus 60k, capped at what the EVM window admits per transaction. An estimate
 * that is already over the cap can't succeed under the window: that throws instead of sending a
 * transaction that is sure to run out of gas.
 */
export function gasWithHeadroom(estimate: bigint, cap: bigint): bigint {
  if (estimate > cap) throw new GasCapError(`gas estimate ${estimate} is over the window's per-tx cap ${cap}`);
  const g = (estimate * 3n) / 2n + 60_000n;
  return g > cap ? cap : g;
}

/** Window used by keepers: scoped to CasaKeepers + CasaPlans (§9.4), sized for the bond on top. */
export function keeperWindow(d: Deployments, extraValueWei = 0n): WindowPlan {
  return {
    targets: [d.casaKeepers, d.casaPlans],
    blocks: 17_280n,
    maxTxs: 50n,
    gasPerTx: 1_000_000n,
    maxFeePerGasWei: 250_000_000_000n,
    valueWei: extraValueWei,
  };
}

/** Window used by the owner: scoped to CasaPlans, 3,600 blocks, 10 txs (§10.1), plus fee pools. */
export function ownerWindow(d: Deployments, extraValueWei = 0n): WindowPlan {
  return {
    targets: [d.casaPlans],
    blocks: 3_600n,
    maxTxs: 10n,
    gasPerTx: 3_000_000n,
    maxFeePerGasWei: 250_000_000_000n,
    valueWei: extraValueWei,
    refreshBelowBlocks: 300n,
    refreshBelowTxs: 2n,
  };
}

/** Window used by the Coalmine solver: scoped to the rung it claims. */
export function solverWindow(rung: Hex): WindowPlan {
  return { targets: [rung], blocks: 1_200n, maxTxs: 6n, gasPerTx: 2_000_000n, maxFeePerGasWei: 250_000_000_000n, refreshBelowBlocks: 700n, refreshBelowTxs: 2n };
}
