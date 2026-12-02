// Keeper progress state: only progress markers and public acks, never secrets (§9.5).
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";

export interface PlanMark {
  idx: number;
  sealedBlock: string;
  acked?: boolean;
  posted?: boolean;
  /** A broadcast txid, "already-moved", or "spent-elsewhere:<txid>". */
  executed?: string;
  /** reportExecution landed for `executed` (only meaningful when it is a txid). */
  reported?: boolean;
  /** Txid of a spend of the source that didn't pay the committed outputs. */
  alert?: string;
  dropped?: boolean;
}
export interface KeeperState {
  lastProcessedBlock: string;
  plans: Record<string, PlanMark>;
}

export function loadState(path: string, fallback: () => KeeperState): KeeperState {
  if (!existsSync(path)) return fallback();
  return JSON.parse(readFileSync(path, "utf8")) as KeeperState;
}

/** Writes the state to a temporary file in the same directory, fsyncs it, then renames it over the old one. */
export function saveStateAtomic(path: string, state: KeeperState): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  const fd = openSync(tmp, "w", 0o644);
  try {
    writeSync(fd, JSON.stringify(state, null, 2) + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmp, path);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

/** A real Bitcoin txid (as opposed to "already-moved" or "spent-elsewhere:…"). */
export const isTxid = (s: string | undefined): s is string => !!s && /^[0-9a-f]{64}$/i.test(s);

/** What the reconcile loop should (re)start for a plan in a given on-chain state. */
export function reconcileAction(mark: PlanMark, stateName: string): "trigger" | "release" | "drop" | null {
  if (mark.dropped) return null;
  if (stateName === "CANCELLED" || stateName === "COMPROMISED") return "drop";
  if (stateName === "TRIGGERED" && mark.acked && !mark.posted) return "trigger";
  if (stateName === "RELEASED" && (!mark.executed || (isTxid(mark.executed) && !mark.reported))) return "release";
  return null;
}
