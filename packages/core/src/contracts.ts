import { isAddress } from "viem";
import type { Hex } from "./constants.js";

export { casaKeepersAbi, casaPlansAbi, coalmineRungAbi, coalmineRegistryAbi } from "./abi.js";

/** Mirrors CasaPlans.State. */
export enum PlanState { NONE, ACTIVE, PENDING_APPROVAL, TRIGGERED, RELEASED, CANCELLED, COMPROMISED }
/** Mirrors CasaPlans.Policy. */
export enum Policy { MONITOR, REQUIRE_APPROVAL, PRE_AUTHORIZED }
/** Mirrors CasaPlans.Kind. */
export enum TriggerKind { NONE, PANIC, HEARTBEAT, RUNG, RUNG_APPROVED }
/** Mirrors CoalmineRung.Category. Never merge these in the UI or docs. */
export enum RungCategory {
  CLASSICAL_BENCHMARK,
  QUANTUM_HARDWARE_CLAIM,
  REPRODUCED_QUANTUM_RESULT,
  CONFIRMED_VULNERABILITY,
  ALGORITHM_ADVISORY,
}
/** Mirrors CoalmineRung.State. */
export enum RungState { DEPLOYED, ACTIVE, BROKEN }

export const TRIGGER = { PANIC: 1, HEARTBEAT: 2, RUNG: 4 } as const;
export type TriggerName = keyof typeof TRIGGER;

export function triggerMask(names: TriggerName[]): number {
  return names.reduce((m, n) => m | TRIGGER[n], 0);
}

export function triggerNames(mask: number): TriggerName[] {
  return (Object.keys(TRIGGER) as TriggerName[]).filter((n) => (mask & TRIGGER[n]) !== 0);
}

/** deployments/qorechain-diana.json, as written by contracts/script/Deploy.s.sol (spec v1.2). */
export interface Deployments {
  chainId: string;
  evmChainId: number;
  casaKeepers: Hex;
  casaPlans: Hex;
  coalmineRegistry: Hex;
  coalmineRung: Hex;
  coalmineRungBackup: Hex;
  deployer: Hex;
  deployedAtBlock: number;
  rungParams?: string;
  rungBits?: number;
}

/** Validates a parsed deployments object (browser-safe; see @casa/core/node for file loading). */
export function parseDeployments(raw: unknown): Deployments {
  const d = raw as Record<string, unknown>;
  for (const k of ["casaKeepers", "casaPlans", "coalmineRegistry", "coalmineRung", "coalmineRungBackup", "deployer"]) {
    if (typeof d[k] !== "string" || !isAddress(d[k] as string, { strict: false })) {
      throw new Error(`deployments: ${k} must be an address`);
    }
  }
  if (typeof d.chainId !== "string") throw new Error("deployments: chainId missing");
  if (typeof d.evmChainId !== "number") throw new Error("deployments: evmChainId missing");
  return d as unknown as Deployments;
}
