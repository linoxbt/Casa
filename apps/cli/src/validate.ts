// Schema validation for plan creation (POST /api/plans and `casa plan create`). Pure: no chain or
// file access, so it runs before anything touches a keeper card or the network.
import { AppError } from "./errors.js";

export const KEEPER_NAME_RE = /^[a-z0-9-]{1,32}$/;
export const POLICY_NAMES = ["MONITOR", "REQUIRE_APPROVAL", "PRE_AUTHORIZED"] as const;
export type PolicyName = (typeof POLICY_NAMES)[number];
export const TRIGGER_NAMES = ["PANIC", "HEARTBEAT", "RUNG"] as const;
export type TriggerNameStr = (typeof TRIGGER_NAMES)[number];
/** CasaPlans.MAX_KEEPERS. */
export const MAX_KEEPERS = 9;
export const MIN_HEARTBEAT_SECONDS = 600;
export const DEFAULT_HEARTBEAT_SECONDS = 7 * 86400;
const FEE_RE = /^(0|[1-9]\d{0,8})(\.\d{1,18})?$/;

const POLICY_ALIASES: Record<string, PolicyName> = {
  MONITOR: "MONITOR", monitor: "MONITOR",
  REQUIRE_APPROVAL: "REQUIRE_APPROVAL", approval: "REQUIRE_APPROVAL",
  PRE_AUTHORIZED: "PRE_AUTHORIZED", preauth: "PRE_AUTHORIZED",
};

export interface ValidPlanRequest {
  keepers: string[];
  threshold: number;
  policy: PolicyName;
  triggers: TriggerNameStr[];
  heartbeatSeconds: number;
  /** 0 unless RUNG is a trigger. */
  rungId: number;
  feeQor: string;
  demo: boolean;
  iUnderstandOldTxIsLive: boolean;
}

const bad = (message: string, field?: string): never => {
  throw new AppError("BAD_REQUEST", message, field ? { field } : undefined);
};

const isInt = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x);
/** An integer given as a JSON number or as a string of digits. */
function intOf(x: unknown, field: string): number {
  if (isInt(x)) return x;
  if (typeof x === "string" && /^\d{1,15}$/.test(x)) return Number(x);
  return bad(`${field} must be an integer`, field);
}

/** Validates an untrusted plan-creation request. Throws AppError BAD_REQUEST with a precise message. */
export function validatePlanRequest(raw: unknown): ValidPlanRequest {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) bad("body must be a JSON object");
  const b = raw as Record<string, unknown>;

  if (!Array.isArray(b.keepers)) bad("keepers must be an array of keeper names", "keepers");
  const keepers = b.keepers as unknown[];
  keepers.forEach((k, i) => {
    if (typeof k !== "string" || !KEEPER_NAME_RE.test(k)) bad(`keepers[${i}] must match ${KEEPER_NAME_RE.source}`, "keepers");
  });
  if (keepers.length < 2 || keepers.length > MAX_KEEPERS) bad(`keepers must list 2 to ${MAX_KEEPERS} names`, "keepers");
  if (new Set(keepers).size !== keepers.length) bad("keepers must not repeat a name", "keepers");

  if (!isInt(b.threshold)) bad("threshold must be an integer", "threshold");
  const threshold = b.threshold as number;
  if (threshold < 2 || threshold > keepers.length) bad(`threshold must be between 2 and ${keepers.length} (the number of keepers)`, "threshold");

  if (typeof b.policy !== "string" || !Object.hasOwn(POLICY_ALIASES, b.policy)) bad(`policy must be one of ${POLICY_NAMES.join(", ")}`, "policy");
  const policy = POLICY_ALIASES[b.policy as string]!;

  if (!Array.isArray(b.triggers) || b.triggers.length === 0) bad("triggers must be a non-empty array", "triggers");
  const triggers = (b.triggers as unknown[]).map((t, i) => {
    if (typeof t !== "string" || !(TRIGGER_NAMES as readonly string[]).includes(t)) bad(`triggers[${i}] must be one of ${TRIGGER_NAMES.join(", ")}`, "triggers");
    return t as TriggerNameStr;
  });
  if (new Set(triggers).size !== triggers.length) bad("triggers must not repeat", "triggers");

  if (typeof b.feeQor !== "string" || !FEE_RE.test(b.feeQor)) bad("feeQor must be a decimal string, e.g. \"1.5\"", "feeQor");
  const feeQor = b.feeQor as string;
  if (!/[1-9]/.test(feeQor)) bad("feeQor must be greater than 0", "feeQor");
  // The minimum (CasaPlans.minFeePerShare × threshold) is read from the contract by createPlan.

  let heartbeatSeconds = DEFAULT_HEARTBEAT_SECONDS;
  if (triggers.includes("HEARTBEAT") && (b.heartbeatSeconds === undefined || b.heartbeatSeconds === null)) {
    bad("heartbeatSeconds is required with the HEARTBEAT trigger", "heartbeatSeconds");
  }
  if (b.heartbeatSeconds !== undefined && b.heartbeatSeconds !== null) {
    if (!isInt(b.heartbeatSeconds)) bad("heartbeatSeconds must be an integer", "heartbeatSeconds");
    heartbeatSeconds = b.heartbeatSeconds as number;
    if (heartbeatSeconds < MIN_HEARTBEAT_SECONDS) bad(`heartbeatSeconds must be at least ${MIN_HEARTBEAT_SECONDS}`, "heartbeatSeconds");
  }

  let rungId = 0;
  if (triggers.includes("RUNG")) {
    if (b.rungId === undefined || b.rungId === null) bad("rungId is required with the RUNG trigger", "rungId");
    rungId = intOf(b.rungId, "rungId");
    if (rungId < 1) bad("rungId must be at least 1", "rungId");
  }

  if (b.demo !== undefined && typeof b.demo !== "boolean") bad("demo must be a boolean", "demo");
  if (b.iUnderstandOldTxIsLive !== undefined && typeof b.iUnderstandOldTxIsLive !== "boolean") {
    bad("iUnderstandOldTxIsLive must be a boolean", "iUnderstandOldTxIsLive");
  }

  return {
    keepers: keepers as string[], threshold, policy, triggers, heartbeatSeconds, rungId, feeQor,
    demo: b.demo === true, iUnderstandOldTxIsLive: b.iUnderstandOldTxIsLive === true,
  };
}

/** "600s", "10m", "7d" → seconds. */
export function parseDuration(s: string): bigint {
  const m = /^(\d{1,12})(s|m|h|d)?$/.exec(s);
  if (!m) throw new AppError("BAD_REQUEST", `bad duration ${s} (e.g. 600s, 10m, 7d)`);
  return BigInt(m[1]!) * ({ s: 1n, m: 60n, h: 3600n, d: 86400n } as const)[(m[2] ?? "s") as "s"];
}

const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
/** The optional `messageHex` a client echoes back: the exact bytes it showed the user. */
export function optionalMessageHex(x: unknown): `0x${string}` | undefined {
  if (x === undefined || x === null) return undefined;
  if (typeof x !== "string" || !/^0x([0-9a-fA-F]{2}){1,512}$/.test(x)) {
    throw new AppError("BAD_REQUEST", "messageHex must be 0x-prefixed even-length hex", { field: "messageHex" });
  }
  return x as `0x${string}`;
}
export const isPlanId = (x: string) => BYTES32_RE.test(x);
