#!/usr/bin/env tsx
// casa: the owner CLI (spec §10.1, plus `revoke` from spec v1.2 §2). Keys stay in this process.
import { parseArgs } from "node:util";
import { parseEther, type Hex } from "viem";
import { PlanState, casaPlansAbi, coalmineRungAbi } from "@casa/core";
import { createBtcKey, loadOrCreateBtcKey } from "@casa/btc";
import { closeWindow, ensureWindow, explorerTx, getPlan, ownerWindow, publicClient, sendEvm, windowStatus } from "@casa/qore";
import * as O from "./owner.js";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    address: { type: "string" },
    keepers: { type: "string", default: process.env.CASA_KEEPERS ?? "k1,k2,k3,k4,k5" },
    threshold: { type: "string", default: "3" },
    policy: { type: "string", default: "monitor" },
    triggers: { type: "string", default: "panic" },
    heartbeat: { type: "string", default: "7d" },
    rung: { type: "string", default: "1" },
    fee: { type: "string", default: "1.5" },
    demo: { type: "boolean", default: false },
    to: { type: "string" },
    port: { type: "string", default: process.env.CASA_API_PORT ?? "8787" },
    "import-wif": { type: "string" },
    yes: { type: "boolean", short: "y", default: false },
    json: { type: "boolean", default: false },
  },
});

const out = (x: unknown) => console.log(JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));

function requireYes(what: string) {
  if (!values.yes) {
    console.error(`${what}: add --yes to confirm.`);
    process.exit(2);
  }
}

async function cmdInit() {
  const id = await O.owner();
  const src = values["import-wif"] ? createBtcKey("owner-source", { wif: values["import-wif"] }) : loadOrCreateBtcKey("owner-source");
  const harbor = loadOrCreateBtcKey("owner-harbor");
  out({ owner: { cosmos: id.cosmos, evm: id.evm }, signetSource: src.address, signetHarbor: harbor.address });
}

async function cmdWindow(sub: string) {
  const id = await O.owner();
  const d = O.deployments();
  if (sub === "open") {
    const r = await ensureWindow(id, ownerWindow(d, parseEther(values.fee!)));
    out({ opened: r.opened, txHash: r.txHash, ...r.status });
  } else if (sub === "close") {
    const tx = await closeWindow(id);
    console.log(tx ? explorerTx(tx) : "no live window");
  } else out(await windowStatus(id));
}

async function cmdAction(cmd: O.ActionName, planId: Hex) {
  if (cmd === "cancel") console.log(`WARNING: ${await O.cancelWarning(planId)} (casa revoke ${planId})`);
  if (cmd === "panic" || cmd === "cancel") requireYes(cmd);
  const r = await O.ownerAction(cmd, planId);
  console.log(`message ${r.messageHex}`);
  console.log(`ML-DSA-87 signature ${r.signatureBytes} bytes`);
  console.log(`${cmd} ${r.link}`);
}

/** Permissionless triggers (§6.4): missed heartbeat, or a broken Coalmine rung under the plan's policy. */
async function cmdTrigger(planId: Hex) {
  const d = O.deployments();
  const id = await O.owner();
  const pl = await getPlan(d, planId);
  const pub = publicClient();
  const expired = await pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "isExpired", args: [planId] });
  const broken = pl.rungId > 0n && !/^0x0+$/.test(pl.rung)
    ? await pub.readContract({ address: pl.rung, abi: coalmineRungAbi, functionName: "isBroken", args: [pl.rungId] })
    : false;
  const fn = expired ? "triggerByHeartbeat" : broken ? "onRungBroken" : null;
  if (!fn) return console.log(`nothing to trigger: heartbeat ${expired ? "expired" : "fresh"}, rung ${broken ? "broken" : "intact"}`);
  const { hash } = await sendEvm(id, { address: d.casaPlans, abi: casaPlansAbi, functionName: fn, args: [planId] }, ownerWindow(d));
  const after = await getPlan(d, planId);
  console.log(`${fn} ${explorerTx(hash)} → ${after.stateName}${after.state === PlanState.TRIGGERED ? `, releaseNotBefore block ${after.releaseNotBefore}` : ""}`);
}

const [cmd, sub, arg] = positionals;
const usage = `casa <command>
  init [--import-wif WIF]     owner identity, signet source and harbor keys
  status                      identity, balance, ML-DSA status, window, local plans
  register                    register the owner's ML-DSA-87 key
  window open|status|close    owner window scoped to CasaPlans
  scan [--address tb1…]       exposure report
  harbor check                harbor rules
  keepers                     active keepers, KEM and card checks
  plan create [--keepers k1,…] [--threshold 3] [--policy monitor|approval|preauth]
              [--triggers panic,heartbeat,rung] [--heartbeat 7d] [--rung 1] [--fee 1.5] [--demo]
  plan status <planId>        plans                list local plans
  heartbeat|approve <planId>
  panic|cancel <planId> --yes
  trigger <planId>            permissionless: missed heartbeat or broken rung (per policy)
  revoke <planId> [--to tb1…] --yes   spend the source UTXOs: the only real revocation
  rung                        Coalmine rungs
  serve [--port 8787]         local API + dashboard on 127.0.0.1`;

try {
  switch (cmd) {
    case "init": await cmdInit(); break;
    case "status": out({ ...(await O.identity()), plans: O.plans().map((p) => p.planId) }); break;
    case "register": out(await O.register()); break;
    case "window": await cmdWindow(sub ?? "status"); break;
    case "scan": out(await O.exposure(values.address)); break;
    case "harbor": out(await O.harborCheck(values.address)); break;
    case "keepers": {
      const rows = await O.keepers();
      values.json ? out(rows) : console.table(rows.map(({ link: _l, cosmos: _c, ...r }) => r));
      break;
    }
    case "plans": out(O.plans()); break;
    case "plan":
      if (sub === "create") {
        await O.createPlan({
          keepers: values.keepers!.split(",").map((s) => s.trim()), threshold: Number(values.threshold), policy: values.policy!,
          triggers: values.triggers!.split(","), heartbeat: values.heartbeat, rungId: values.rung, feeQor: values.fee!, demo: values.demo,
        }, console.log);
      } else if (sub === "status" && arg) out(await O.planView(arg as Hex));
      else console.log(usage);
      break;
    case "heartbeat": case "panic": case "approve": case "cancel":
      if (!sub) throw new Error(`${cmd} <planId>`);
      await cmdAction(cmd, sub as Hex);
      break;
    case "trigger":
      if (!sub) throw new Error("trigger <planId>");
      await cmdTrigger(sub as Hex);
      break;
    case "revoke":
      if (!sub) throw new Error("revoke <planId>");
      requireYes("revoke (spends the plan's source UTXOs to a fresh address)");
      out(await O.revoke(sub as Hex, values.to));
      break;
    case "rung": out(await O.coalmine()); break;
    case "serve": {
      const { serve } = await import("./serve.js");
      await serve(Number(values.port));
      break;
    }
    default: console.log(usage);
  }
} catch (err) {
  console.error(`error: ${(err as Error).message}`);
  process.exit(1);
}
