// Native-lane transactions from a unified account (spec §4): EthNativeSigner signs with the eth
// key (classical) plus ML-DSA-87 (hybrid). Gas comes from a simulation of the signed tx.
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  calculateFee,
  recommendedGasPriceUqor,
  resolveSignBytesVersion,
  type EncodeObject,
} from "@qorechain/sdk";
import { hasExactSimulation, simulateTx, suggestGasLimit } from "@qorechain/qoresign/network";
import { loadConfig, type QoreConfig } from "./config.js";
import type { Identity } from "./identity.js";

export class NotFundedError extends Error {}
export class TxFailedError extends Error {
  constructor(public code: number, public rawLog: string, public txHash?: string) {
    super(`native tx failed (code ${code})${txHash ? ` ${txHash}` : ""}: ${rawLog.slice(0, 300)}`);
  }
}

export async function accountInfo(
  address: string,
  cfg: QoreConfig = loadConfig(),
): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetch(`${cfg.rest}/cosmos/auth/v1beta1/accounts/${address}`);
  if (res.status === 404) throw new NotFundedError(`${address} has no account on chain yet: fund it first`);
  const body = (await res.json()) as { account?: Record<string, any> };
  if (!res.ok || !body.account) throw new Error(`account lookup for ${address} failed: HTTP ${res.status}`);
  const a = body.account.base_account ?? body.account;
  return { accountNumber: BigInt(a.account_number ?? 0), sequence: BigInt(a.sequence ?? 0) };
}

export async function balanceUqor(address: string, cfg: QoreConfig = loadConfig()): Promise<bigint> {
  const res = await fetch(`${cfg.rest}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  if (!res.ok) throw new Error(`balance lookup for ${address} failed: HTTP ${res.status}`);
  const body = (await res.json()) as { balance?: { amount?: string } };
  return BigInt(body.balance?.amount ?? "0");
}

let transportCache: { rpc: string; client: Promise<StargateClient> } | undefined;
function transport(cfg: QoreConfig): Promise<StargateClient> {
  if (!transportCache || transportCache.rpc !== cfg.rpc) {
    transportCache = { rpc: cfg.rpc, client: StargateClient.connect(cfg.rpc) };
  }
  return transportCache.client;
}

export interface NativeTxResult {
  txHash: string;
  height?: number;
  gasUsed?: bigint;
  gasWanted?: bigint;
}

/**
 * Signs (classical for the PQC key registration only, hybrid otherwise), simulates for gas, and
 * broadcasts, waiting for inclusion. Throws TxFailedError on a non-zero code.
 */
export async function sendNative(
  id: Identity,
  messages: EncodeObject[],
  opts: { mode?: "hybrid" | "classical"; memo?: string; cfg?: QoreConfig } = {},
): Promise<NativeTxResult> {
  const cfg = opts.cfg ?? loadConfig();
  const signMode = opts.mode ?? "hybrid";
  const signer = new EthNativeSigner(id.account, { signMode, rest: cfg.rest });
  const { accountNumber, sequence } = await accountInfo(id.cosmos, cfg);
  const gasPrice = `${await recommendedGasPriceUqor({ rest: cfg.rest })}uqor`;
  const signBytesVersion = await resolveSignBytesVersion({ chainId: cfg.chainId, rest: cfg.rest });
  const base = { chainId: cfg.chainId, accountNumber, sequence, messages, memo: opts.memo, signBytesVersion };

  const probe = signer.sign({ ...base, fee: calculateFee(2_000_000, gasPrice) });
  const exact = await hasExactSimulation({ rest: cfg.rest });
  const sim = await simulateTx({ rest: cfg.rest, txBytes: probe.txRawBytes, exactSimulation: exact });
  const gas = sim.suggestedGasLimit ?? suggestGasLimit(sim.gasUsed, exact);
  const fee = calculateFee(gas.toString(), gasPrice);

  const res = await signer.signAndBroadcast(await transport(cfg), { ...base, fee });
  if (res.code !== 0) throw new TxFailedError(res.code, res.rawLog ?? "", res.transactionHash);
  return { txHash: res.transactionHash, height: res.height, gasUsed: res.gasUsed, gasWanted: res.gasWanted };
}

export function explorerTx(hash: string, cfg: QoreConfig = loadConfig()): string {
  return `${cfg.explorer}/tx/${hash}`;
}
