// Typed errors for `casa serve`, the read-only preview and the CLI (spec App. D error codes).
// Every error is mapped explicitly: by class, by the chain's exact window-rejection texts, by the
// decoded contract error name, or by an HTTP 429 status. Anything else is INTERNAL.
import { BaseError, ContractFunctionRevertedError, HttpRequestError } from "viem";
import { PqcKeyMissingError } from "@casa/qore";
import { EsploraError } from "@casa/btc";

export const APP_CODES = [
  "BAD_REQUEST",
  "UNAUTHORIZED",
  "WINDOW_EXHAUSTED",
  "PQC_KEY_MISSING",
  "KEEPER_CARD_INVALID",
  "KEM_MISMATCH",
  "HARBOR_USED",
  "NO_UTXOS",
  "CONTRACT_REVERT",
  "RATE_LIMITED",
  "MESSAGE_CHANGED",
  "NOTHING_TO_REVOKE",
  "INTERNAL",
] as const;
export type AppCode = (typeof APP_CODES)[number];

const STATUS: Record<AppCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  WINDOW_EXHAUSTED: 409,
  PQC_KEY_MISSING: 409,
  KEEPER_CARD_INVALID: 409,
  KEM_MISMATCH: 409,
  HARBOR_USED: 409,
  NO_UTXOS: 409,
  CONTRACT_REVERT: 409,
  RATE_LIMITED: 429,
  MESSAGE_CHANGED: 409,
  NOTHING_TO_REVOKE: 409,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly status: number;
  constructor(public readonly code: AppCode, message: string, public readonly detail?: unknown, status?: number) {
    super(message);
    this.name = "AppError";
    this.status = status ?? STATUS[code];
  }
}

/**
 * The chain's EVM-window rejection texts and codes, as classified by
 * @qorechain/evm `classifyEvmWindowRejection` 0.14.0 (copied here: @casa/cli doesn't depend on it).
 */
const WINDOW_TEXTS: [RegExp, "no-pqc-key" | "exhausted" | "no-window" | "invalid"][] = [
  [/has no registered post-quantum key/i, "no-pqc-key"],
  [/does not admit this transaction/i, "exhausted"],
  [/EVM authorisation window exhausted/i, "exhausted"],
  [/no open EVM authorisation window/i, "no-window"],
  [/invalid EVM authorisation window/i, "invalid"],
  [/EVM sender is not established/i, "invalid"],
];

function texts(x: unknown, depth = 0): string[] {
  if (x === null || x === undefined || depth > 5) return [];
  if (typeof x === "string") return [x];
  if (typeof x !== "object") return [];
  const o = x as Record<string, unknown>;
  const own = [o.log, o.rawLog, o.message, o.details, o.shortMessage].filter((t): t is string => typeof t === "string");
  return [...own, ...texts(o.cause, depth + 1)];
}

export function windowRejection(x: unknown): "no-pqc-key" | "exhausted" | "no-window" | "invalid" | undefined {
  if (x === null || x === undefined) return undefined;
  for (const t of texts(x)) for (const [re, kind] of WINDOW_TEXTS) if (re.test(t)) return kind;
  const o = x as { codespace?: unknown; code?: unknown };
  if (typeof x === "object" && o.codespace === "pqc") {
    switch (Number(o.code)) {
      case 26: return "no-window";
      case 27: return "exhausted";
      case 28: return "invalid";
    }
  }
  return undefined;
}

/** The decoded custom-error name of a contract revert, if `err` is one. */
export function revertName(err: unknown): string | undefined {
  if (!(err instanceof BaseError)) return undefined;
  const r = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
  if (!r) return undefined;
  return r.data?.errorName ?? r.reason ?? "revert";
}

function httpStatus(err: unknown): number | undefined {
  if (err instanceof EsploraError) return err.status;
  if (err instanceof BaseError) {
    const h = err.walk((e) => e instanceof HttpRequestError) as HttpRequestError | null;
    return h?.status;
  }
  return undefined;
}

/** Maps any thrown value to an App. D error. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof PqcKeyMissingError) return new AppError("PQC_KEY_MISSING", err.message);
  const w = windowRejection(err);
  if (w === "no-pqc-key") return new AppError("PQC_KEY_MISSING", "the owner account has no registered ML-DSA-87 key: run `casa register`");
  if (w) return new AppError("WINDOW_EXHAUSTED", `the EVM window refused the transaction (${w}): run \`casa window open\``, { kind: w });
  const name = revertName(err);
  if (name) return new AppError("CONTRACT_REVERT", `contract reverted: ${name}`, { errorName: name });
  // sendEvm's own message for a mined transaction whose receipt status is "reverted".
  const mined = /^([A-Za-z]+) reverted in (0x[0-9a-fA-F]{64})$/.exec(String((err as Error)?.message ?? ""));
  if (mined) return new AppError("CONTRACT_REVERT", `${mined[1]} reverted on chain`, { txHash: mined[2] });
  if (httpStatus(err) === 429) return new AppError("RATE_LIMITED", "an upstream service is rate limiting; retry shortly");
  return new AppError("INTERNAL", String((err as Error)?.message ?? err).slice(0, 300));
}

export function errorBody(e: AppError) {
  return { error: { code: e.code, message: e.message, detail: e.detail ?? {} } };
}
