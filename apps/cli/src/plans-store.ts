// Local, non-secret record of the owner's plans: what `revoke` and `status` need after K is gone.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import { loadConfig } from "@casa/qore";

export interface PlanRecord {
  planId: Hex;
  salt: Hex;
  txHash: Hex;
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
}

const dir = () => join(loadConfig().identityDir, "plans");

export function savePlan(r: PlanRecord) {
  if (!existsSync(dir())) mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir(), `${r.planId}.json`), JSON.stringify(r, null, 2) + "\n", { mode: 0o600 });
}

export function loadPlanRecord(planId: string): PlanRecord | null {
  const p = join(dir(), `${planId.toLowerCase()}.json`);
  const q = join(dir(), `${planId}.json`);
  for (const f of [p, q]) if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  return null;
}

export function listPlanRecords(): PlanRecord[] {
  if (!existsSync(dir())) return [];
  return readdirSync(dir()).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir(), f), "utf8")));
}
