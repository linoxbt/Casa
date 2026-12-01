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
import { ensureWindow, waitBlocks, type WindowPlan } from "./window.js";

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
  return createPublicClient({ chain: qorechainTestnet(cfg), transport: http(cfg.evmRpc, { retryCount: 3 }) });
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

/**
 * Sends a contract write from `id`. Before sending, makes sure the window is live and scoped to
 * `window.targets` (value-aware sizing). On a window refusal, reopens and retries once.
 */
export async function sendEvm<TAbi extends Abi, F extends ContractFunctionName<TAbi, "nonpayable" | "payable">>(
  id: Identity,
  w: EvmWrite<TAbi, F>,
  window: WindowPlan,
  cfg: QoreConfig = loadConfig(),
): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
  const chain = qorechainTestnet(cfg);
  const pub = publicClient(cfg);
  const wallet = createWalletClient({ chain, transport: http(cfg.evmRpc), account: privateKeyToAccount(id.account.privateKey as Hex) });

  const opened = await ensureWindow(id, window, cfg);
  if (opened.opened) await waitBlocks(2, cfg); // opening advanced the nonce

  for (let attempt = 0; attempt < 2; attempt++) {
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
      const nonce = await pub.getTransactionCount({ address: wallet.account.address, blockTag: "pending" });
      const hash = await wallet.writeContract({ ...(request as object), nonce } as never);
      const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
      if (receipt.status !== "success") throw new Error(`${String(w.functionName)} reverted in ${hash}`);
      return { hash, receipt };
    } catch (err) {
      const kind = classifyEvmWindowRejection(err);
      if (kind === "no-pqc-key") throw new PqcKeyMissingError(`${id.cosmos} has no registered ML-DSA-87 key`);
      if ((kind === "no-window" || kind === "exhausted") && attempt === 0) {
        await ensureWindow(id, { ...window, refreshBelowBlocks: 1n << 62n }, cfg); // force a reopen
        await waitBlocks(2, cfg);
        continue;
      }
      throw err;
    }
  }
  throw new Error("unreachable");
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
