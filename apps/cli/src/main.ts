#!/usr/bin/env tsx
// casa: the owner CLI (spec §10.1, plus `revoke` from spec v1.2 §2). Keys stay in this process.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { parseEther, type Hex } from "viem";
import { PlanState, casaPlansAbi, coalmineRungAbi } from "@casa/core";
import { createBtcKey, loadOrCreateBtcKey } from "@casa/btc";
import { closeWindow, ensureWindow, explorerTx, getPlan, ownerWindow, publicClient, sendEvm, windowStatus } from "@casa/qore";
import * as O from "./owner.js";
import { isActionName } from "./chain.js";
import { toAppError } from "./errors.js";
import { isPlanId, parseDuration } from "./validate.js";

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
    // The WIF is read from stdin (or --import-wif-file), never from argv: argv shows up in `ps` and shell history.
    "import-wif": { type: "boolean", default: false },
    "import-wif-file": { type: "string" },
    "i-understand-old-tx-is-live": { type: "boolean", default: false },
    "no-wait": { type: "boolean", default: false },
    yes: { type: "boolean", short: "y", default: false },
    json: { type: "boolean", default: false },
  },
});

const out = (x: unknown) => console.log(JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks on the terminal unless --yes. Without a terminal, --yes is required. */
async function confirm(what: string): Promise<void> {
  if (values.yes) return;
  if (!process.stdin.isTTY) {
    console.error(`${what}: add --yes to confirm (no terminal to ask on).`);
    process.exit(2);
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answer = (await rl.question(`${what}? Type "yes" to continue: `)).trim().toLowerCase();
  rl.close();
  if (answer !== "yes") {
    console.error("aborted: nothing was signed or sent.");
    process.exit(2);
  }
}

function planIdArg(x: string | undefined, usageLine: string): Hex {
  if (!x || !isPlanId(x)) throw new Error(`usage: casa ${usageLine} (planId is 0x + 64 hex)`);
  return x.toLowerCase() as Hex;
}

async function readWif(): Promise<string | undefined> {
  if (values["import-wif-file"]) return readFileSync(values["import-wif-file"], "utf8").trim();
  if (!values["import-wif"]) return undefined;
  if (process.stdin.isTTY) console.error("Paste the signet WIF, then press Enter and Ctrl-D (it is not echoed back by casa):");
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const wif = Buffer.concat(chunks).toString("utf8").trim();
  if (!wif) throw new Error("no WIF on stdin");
  return wif;
}

async function cmdInit() {
  if (positionals.length > 1) throw new Error("init takes no positional arguments; pass a WIF on stdin with --import-wif, or --import-wif-file <path>");
  const id = await O.owner();
  const wif = await readWif();
  const src = wif ? createBtcKey("owner-source", { wif }) : loadOrCreateBtcKey("owner-source");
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

/** Shows the exact message and signature size (and the soft-cancel warning) before signing anything. */
async function cmdAction(cmd: O.ActionName, planId: Hex) {
  const prep = await O.prepareAction(cmd, planId);
  console.log(`action    ${cmd} (nonce ${prep.nonce})`);
  console.log(`message   ${prep.messageHex}`);
  console.log(`signature ML-DSA-87, ${prep.signatureBytes} bytes`);
  if (prep.warning) console.log(`WARNING: ${prep.warning}`);
  await confirm(`Sign and send ${cmd} for ${planId}`);
  // The signed bytes must be the ones shown: a nonce change in between refuses (MESSAGE_CHANGED).
  const r = await O.ownerAction(cmd, planId, { expectMessageHex: prep.messageHex });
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

/** Revocation is final only once the spend confirms: report "broadcast" until then. */
async function cmdRevoke(planId: Hex) {
  await confirm(`Revoke ${planId}: spend its source UTXOs to a fresh address`);
  const r = await O.revoke(planId, values.to);
  out(r);
  console.log(`broadcast, not final until confirmed: ${r.link}`);
  if (values["no-wait"]) return;
  let misses = 0;
  for (;;) {
    const s = await O.revocationStatus(planId, r.txid);
    if (s.confirmed) {
      console.log(`revoked: ${r.txid} confirmed in block ${s.blockHeight}. The plan's pre-signed transaction can no longer be broadcast.`);
      return;
    }
    misses = s.known ? 0 : misses + 1;
    if (misses >= 10) {
      console.error(`not revoked: ${r.txid} is no longer seen by Esplora (replaced or dropped?). Run \`casa revoke ${planId}\` again.`);
      process.exit(1);
    }
    console.log(`waiting for a confirmation (${s.known ? "in mempool" : "not seen yet"}); Ctrl-C stops waiting, not the revocation`);
    await sleep(20_000);
  }
}

const [cmd, sub, arg] = positionals;
const usage = `casa <command>
  init [--import-wif < wif.txt | --import-wif-file path]   owner identity, signet source and harbor keys
  status                      identity, balance, ML-DSA status, window, local plans
  register                    register the owner's ML-DSA-87 key
  window open|status|close    owner window scoped to CasaPlans
  scan [--address tb1…]       exposure report
  harbor check                harbor rules
  harbor new                  create a fresh harbor key and make it current (a used harbor is refused)
  keepers                     active keepers, KEM and card checks
  plan create [--keepers k1,…] [--threshold 3] [--policy monitor|approval|preauth]
              [--triggers panic,heartbeat,rung] [--heartbeat 7d] [--rung 1] [--fee 1.5] [--demo]
              [--i-understand-old-tx-is-live]
  plan status <planId>        plans                list local plans
  heartbeat|approve|panic|cancel <planId> [--yes]   shows the exact message, then asks before signing
  trigger <planId>            permissionless: missed heartbeat or broken rung (per policy)
  revoke <planId> [--to tb1…] [--yes] [--no-wait]   spend the source UTXOs: the only real revocation
  rung                        Coalmine rungs
  serve [--port 8787]         local API + dashboard on 127.0.0.1`;

try {
  switch (cmd) {
    case "init": await cmdInit(); break;
    case "status": out({ ...(await O.identity()), plans: O.plans().map((p) => p.planId) }); break;
    case "register": out(await O.register()); break;
    case "window": await cmdWindow(sub ?? "status"); break;
    case "scan": out(await O.exposure(values.address)); break;
    case "harbor": out(sub === "new" ? await O.newHarbor() : await O.harborCheck(values.address)); break;
    case "keepers": {
      const rows = await O.keepers();
      values.json ? out(rows) : console.table(rows.map(({ link: _l, cosmos: _c, ...r }) => r));
      break;
    }
    case "plans": out(O.plans()); break;
    case "plan":
      if (sub === "create") {
        const triggers = values.triggers!.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
        await O.createPlan({
          keepers: values.keepers!.split(",").map((s) => s.trim()), threshold: Number(values.threshold), policy: values.policy!,
          triggers, heartbeatSeconds: Number(parseDuration(values.heartbeat!)), rungId: triggers.includes("RUNG") ? Number(values.rung) : undefined,
          feeQor: values.fee!, demo: values.demo, iUnderstandOldTxIsLive: values["i-understand-old-tx-is-live"],
        }, console.log);
      } else if (sub === "status") out(await O.planView(planIdArg(arg, "plan status <planId>")));
      else console.log(usage);
      break;
    case "heartbeat": case "panic": case "approve": case "cancel":
      if (!isActionName(cmd)) throw new Error(usage);
      await cmdAction(cmd, planIdArg(sub, `${cmd} <planId>`));
      break;
    case "trigger":
      await cmdTrigger(planIdArg(sub, "trigger <planId>"));
      break;
    case "revoke":
      await cmdRevoke(planIdArg(sub, "revoke <planId>"));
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
  const e = toAppError(err);
  console.error(`error${e.code === "INTERNAL" ? "" : ` [${e.code}]`}: ${e.message}`);
  process.exit(1);
}
