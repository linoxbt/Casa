// Starts keeper daemons as child processes and watches their health endpoints (E1, E2).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PlanState } from "@casa/core";
import { getPlan, loadDeploymentsFile } from "@casa/qore";
import type { Hex } from "viem";
import { REPO_ROOT } from "../spikes/common.js";

export const tsx = join(REPO_ROOT, "node_modules", ".bin", "tsx");
export const cli = (args: string[]) => spawnSync(tsx, [join(REPO_ROOT, "apps/cli/src/main.ts"), ...args], { encoding: "utf8", cwd: REPO_ROOT });
export const KEEPERS = (process.env.CASA_KEEPERS ?? "k1,k2,k3,k4,k5").split(",");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function startKeepers(names = KEEPERS) {
  const logDir = join(REPO_ROOT, "state", "logs");
  mkdirSync(logDir, { recursive: true });
  const procs: ChildProcess[] = names.map((k) => {
    const p = spawn(tsx, [join(REPO_ROOT, "apps/keeper/src/main.ts")], { cwd: REPO_ROOT, env: { ...process.env, KEEPER_NAME: k } });
    const out = createWriteStream(join(logDir, `${k}.log`), { flags: "a" });
    p.stdout!.pipe(out);
    p.stderr!.pipe(out);
    return p;
  });
  const stop = () => procs.forEach((p) => p.kill());
  process.on("exit", stop);
  const ports = names.map((k) => 9100 + Number(k.replace(/\D/g, "")));
  const health = async () => Promise.all(ports.map((port) => fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json()).catch(() => null))) as Promise<any[]>;
  return { stop, health, ports };
}

export async function waitAcks(health: () => Promise<any[]>, planId: Hex, want: number) {
  for (let t = 0; t < 60; t++) {
    const acks = (await health()).filter((h) => h?.assignedPlans?.some((p: any) => p.planId === planId && p.acked)).length;
    process.stdout.write(`\r  ${acks}/${want} acked`);
    if (acks === want) break;
    await sleep(5000);
  }
  console.log();
}

export async function waitState(planId: Hex, state: PlanState, tries = 200) {
  const d = loadDeploymentsFile();
  for (let t = 0; t < tries; t++) {
    const pl = await getPlan(d, planId);
    process.stdout.write(`\r  ${pl.stateName}, ${pl.sharesPosted}/${pl.threshold} shares`);
    if (pl.state === state) break;
    await sleep(3000);
  }
  console.log();
}

export async function waitExecuted(health: () => Promise<any[]>, planId: Hex): Promise<string> {
  for (let t = 0; t < 120; t++) {
    for (const h of await health()) {
      const mark = h?.assignedPlans?.find((p: any) => p.planId === planId);
      if (mark?.executed && mark.executed !== "already-moved") return mark.executed;
    }
    await sleep(5000);
  }
  throw new Error("no keeper broadcast within 10 minutes; see state/logs/");
}
