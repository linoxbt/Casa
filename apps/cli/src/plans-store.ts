// Local, non-secret record of the owner's plans: what `revoke` and `status` need after K is gone.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import { loadConfig } from "@casa/qore";
import { AppError } from "./errors.js";

export interface PlanRecord {
  planId: Hex;
  salt: Hex;
  /**
   * "pending": saved before createPlan was sent (planId is deterministic), so a crash between
   * sending and saving can't lose the outpoints. "confirmed": the createPlan receipt succeeded.
   */
  status?: "pending" | "confirmed";
  txHash?: Hex;
  /** QoreChain block of the createPlan receipt (= the PlanCreated log): where log scans start. */
  block?: string;
  createdAt: string;
  source: string;
  harbor: string;
  outpoints: { txid: string; vout: number; value: string }[];
  keepers: { name: string; evm: Hex }[];
  threshold: number;
  policy: string;
  triggers: string[];
  rungId: string;
  demo: boolean;
  lastError?: string;
  /** Latest revocation broadcast (`casa revoke`). Not final until it confirms. */
  revocation?: { txid: string; inputs: { txid: string; vout: number }[]; to: string; feeRate: number; broadcastAt: string; confirmedAt?: string };
}

const dir = () => join(loadConfig().identityDir, "plans");

export function savePlan(r: PlanRecord) {
  if (!existsSync(dir())) mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const target = join(dir(), `${r.planId.toLowerCase()}.json`);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(r, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, target); // atomic replace: a crash never leaves a half-written record
}

export function updatePlan(planId: Hex, patch: Partial<PlanRecord>): PlanRecord | null {
  const r = loadPlanRecord(planId);
  if (!r) return null;
  const next = { ...r, ...patch };
  savePlan(next);
  return next;
}

export function loadPlanRecord(planId: string): PlanRecord | null {
  const p = join(dir(), `${planId.toLowerCase()}.json`);
  const q = join(dir(), `${planId}.json`);
  for (const f of [p, q]) if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  return null;
}

export function listPlanRecords(): PlanRecord[] {
  if (!existsSync(dir())) return [];
  const seen = new Set<string>();
  return readdirSync(dir())
    .filter((f) => /^0x[0-9a-fA-F]{64}\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(dir(), f), "utf8")) as PlanRecord)
    .filter((r) => (seen.has(r.planId.toLowerCase()) ? false : (seen.add(r.planId.toLowerCase()), true)));
}

// ---------------- plan-creation lock (process-wide + lockfile) ----------------

let inProcess = false;

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Runs `fn` while holding the plan-creation lock: one creation per process and per identity
 * directory, so two concurrent creations can't seal the same UTXOs. A lock left by a dead
 * process is taken over.
 */
export async function withCreateLock<T>(fn: () => Promise<T>): Promise<T> {
  if (inProcess) throw new AppError("BAD_REQUEST", "another plan creation is in progress in this process", undefined, 409);
  inProcess = true;
  try {
    if (!existsSync(dir())) mkdirSync(dir(), { recursive: true, mode: 0o700 });
    const lock = join(dir(), ".create.lock");
    for (let attempt = 0; ; attempt++) {
      try {
        writeFileSync(lock, `${process.pid}\n`, { mode: 0o600, flag: "wx" });
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST" || attempt > 0) {
          throw new AppError("BAD_REQUEST", `another plan creation holds ${lock}`, undefined, 409);
        }
        const pid = Number(readFileSync(lock, "utf8").trim());
        if (Number.isInteger(pid) && pid > 0 && pidAlive(pid)) {
          throw new AppError("BAD_REQUEST", `another plan creation (pid ${pid}) is in progress`, undefined, 409);
        }
        unlinkSync(lock); // stale: its process is gone
      }
    }
    try {
      return await fn();
    } finally {
      try { unlinkSync(lock); } catch {}
    }
  } finally {
    inProcess = false;
  }
}
