import { homedir } from "node:os";
import { join } from "node:path";

export interface QoreConfig {
  chainId: string;
  evmChainId: number;
  rest: string;
  rpc: string;
  evmRpc: string;
  evmWs: string;
  explorer: string;
  identityDir: string;
  cardsDir: string;
}

const expandHome = (p: string) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

/** Testnet defaults (spec §3.1, §19), overridable through the environment. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): QoreConfig {
  const chainId = env.QORE_CHAIN_ID ?? "qorechain-diana";
  if (chainId !== "qorechain-diana") throw new Error("Casa is testnet only: QORE_CHAIN_ID must be qorechain-diana");
  return {
    chainId,
    evmChainId: Number(env.QORE_EVM_CHAIN_ID ?? 9800),
    rest: env.QORE_REST_URL ?? "https://api-testnet.qore.host",
    rpc: env.QORE_RPC_URL ?? "https://rpc-testnet.qore.host",
    evmRpc: env.QORE_EVM_RPC_URL ?? "https://evm-testnet.qore.host",
    evmWs: env.QORE_EVM_WS_URL ?? "wss://evm-ws-testnet.qore.host",
    explorer: env.QORE_EXPLORER_URL ?? "https://explore.qore.network",
    identityDir: expandHome(env.CASA_IDENTITY_DIR ?? "~/.config/casa"),
    cardsDir: env.CASA_CARDS_DIR ?? "cards",
  };
}

/** 1 QOR = 10^6 uqor on the native lane = 10^18 wei on the EVM lane. */
export const UQOR_PER_QOR = 1_000_000n;
export const WEI_PER_UQOR = 1_000_000_000_000n;
export const qor = (n: number | string) => BigInt(Math.round(Number(n) * 1e6));
export const fmtQor = (uqor: bigint) => `${(Number(uqor) / 1e6).toFixed(6).replace(/\.?0+$/, "")} QOR`;
