import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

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
  deployments: string;
}

const expandHome = (p: string) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

/** The Casa repository root (the directory with pnpm-workspace.yaml), or the cwd if not inside one. */
export function repoRoot(start = process.cwd()): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const up = dirname(dir);
    if (up === dir) return resolve(start);
    dir = up;
  }
}

/** Relative paths in config are relative to the repo root, not the cwd. */
export const fromRoot = (p: string) => (isAbsolute(p) ? p : join(repoRoot(), p));

/** Testnet defaults (spec §3.1, §19), overridable through the environment. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): QoreConfig {
  const chainId = env.QORE_CHAIN_ID ?? "qorechain-diana";
  if (chainId !== "qorechain-diana") throw new Error("Casa is testnet only: QORE_CHAIN_ID must be qorechain-diana");
  const evmChainId = Number(env.QORE_EVM_CHAIN_ID ?? 9800);
  if (evmChainId !== 9800) throw new Error("Casa is testnet only: QORE_EVM_CHAIN_ID must be 9800");
  return {
    chainId,
    evmChainId,
    rest: env.QORE_REST_URL ?? "https://api-testnet.qore.host",
    rpc: env.QORE_RPC_URL ?? "https://rpc-testnet.qore.host",
    evmRpc: env.QORE_EVM_RPC_URL ?? "https://evm-testnet.qore.host",
    evmWs: env.QORE_EVM_WS_URL ?? "wss://evm-ws-testnet.qore.host",
    explorer: env.QORE_EXPLORER_URL ?? "https://explore.qore.network",
    identityDir: expandHome(env.CASA_IDENTITY_DIR ?? "~/.config/casa"),
    cardsDir: fromRoot(env.CASA_CARDS_DIR ?? "cards"),
    deployments: fromRoot(env.CASA_DEPLOYMENTS ?? "deployments/qorechain-diana.json"),
  };
}

/** 1 QOR = 10^6 uqor on the native lane = 10^18 wei on the EVM lane. */
export const UQOR_PER_QOR = 1_000_000n;
export const WEI_PER_UQOR = 1_000_000_000_000n;
export const qor = (n: number | string) => BigInt(Math.round(Number(n) * 1e6));
export const fmtQor = (uqor: bigint) => `${(Number(uqor) / 1e6).toFixed(6).replace(/\.?0+$/, "")} QOR`;
