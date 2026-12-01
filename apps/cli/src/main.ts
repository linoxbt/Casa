#!/usr/bin/env tsx
// casa: the owner CLI (spec §10.1, plus `revoke` from spec v1.2 §2). Keys stay in this process.
import { readdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { formatEther, parseEther, stringToHex, type Hex } from "viem";
import {
  PlanState,
  Policy,
  TRIGGER,
  casaKeepersAbi,
  casaPlansAbi,
  coalmineRungAbi,
  coalmineRegistryAbi,
  triggerMask,
  type TriggerName,
} from "@casa/core";
import {
  addressUtxos,
  broadcast,
  buildRevocation,
  checkHarbor,
  createBtcKey,
  inputsUnspent,
  loadBtcKey,
  loadOrCreateBtcKey,
  recommendedFeeRate,
  scanAddress,
} from "@casa/btc";
import {
  balanceUqor,
  closeWindow,
  cosmosOf,
  describeIdentity,
  ensurePqcRegistered,
  ensureWindow,
  evmOf,
  explorerTx,
  fmtQor,
  getPlan,
  loadConfig,
  loadDeploymentsFile,
  loadOrCreateIdentity,
  ownerWindow,
  postedShares,
  pqSign,
  pqcRegistration,
  publicClient,
  readCard,
  sendEvm,
  verifyKeeperCard,
  windowStatus,
} from "@casa/qore";
import { buildPlan, type KeeperTarget } from "./build.js";
import { listPlanRecords, loadPlanRecord, savePlan } from "./plans-store.js";

const cfg = loadConfig();
const esplora = { base: process.env.ESPLORA_URL ?? "https://mempool.space/signet/api", fallback: process.env.ESPLORA_FALLBACK_URL || undefined };
const mempoolTx = (txid: string) => `https://mempool.space/signet/tx/${txid}`;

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
    "import-wif": { type: "string" },
    yes: { type: "boolean", short: "y", default: false },
    json: { type: "boolean", default: false },
  },
});

const out = (x: unknown) => console.log(JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
const owner = () => loadOrCreateIdentity("owner", "main");
const deployments = () => loadDeploymentsFile();

function parseDuration(s: string): bigint {
  const m = /^(\d+)(s|m|h|d)?$/.exec(s);
  if (!m) throw new Error(`bad duration ${s} (e.g. 600s, 10m, 7d)`);
  return BigInt(m[1]!) * ({ s: 1n, m: 60n, h: 3600n, d: 86400n } as const)[(m[2] ?? "s") as "s"];
}

const POLICIES: Record<string, Policy> = { monitor: Policy.MONITOR, approval: Policy.REQUIRE_APPROVAL, preauth: Policy.PRE_AUTHORIZED };

function requireYes(what: string) {
  if (!values.yes) {
    console.error(`${what}: add --yes to confirm.`);
    process.exit(2);
  }
}

async function cmdInit() {
  const id = await owner();
  const src = values["import-wif"] ? createBtcKey("owner-source", { wif: values["import-wif"] }) : loadOrCreateBtcKey("owner-source");
  const harbor = loadOrCreateBtcKey("owner-harbor");
  out({ owner: describeIdentity(id), signetSource: src.address, signetHarbor: harbor.address });
}

async function cmdRegister() {
  const id = await owner();
  const res = await ensurePqcRegistered(id);
  console.log(res ? `registered ML-DSA-87 key: ${explorerTx(res.txHash)}` : "ML-DSA-87 key already registered");
}

async function cmdWindow(sub: string) {
  const id = await owner();
  const d = deployments();
  if (sub === "open") {
    const r = await ensureWindow(id, ownerWindow(d, parseEther(values.fee!)));
    out({ opened: r.opened, txHash: r.txHash, ...r.status });
  } else if (sub === "close") {
    const tx = await closeWindow(id);
    console.log(tx ? explorerTx(tx) : "no live window");
  } else out(await windowStatus(id));
}

async function cmdScan() {
  const address = values.address ?? loadBtcKey("owner-source").address;
  out(await scanAddress(address, esplora));
}

async function cmdHarbor() {
  const harbor = values.address ?? loadBtcKey("owner-harbor").address;
  out({ harbor, ...(await checkHarbor(harbor, [loadBtcKey("owner-source").address], esplora)) });
}

/** Resolves keeper names (cards/<name>.json) and checks each one before sealing to it (§6.2). */
async function resolveKeepers(names: string[]): Promise<{ name: string; target: KeeperTarget }[]> {
  const d = deployments();
  const pub = publicClient();
  const res = [];
  for (const name of names) {
    const card = readCard(name);
    const evm = evmOf(card.address);
    const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [evm] });
    const active = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "isActive", args: [evm] });
    if (!active) throw new Error(`keeper ${name} (${evm}) is not active in CasaKeepers`);
    const { recipient } = await verifyKeeperCard(card, { address: card.address, expectedKemKeyHash: info.kemKeyHash });
    res.push({ name, target: { evm, recipient } });
  }
  return res;
}

function cardNames(): string[] {
  return readdirSync(cfg.cardsDir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
}

async function cmdKeepers() {
  const d = deployments();
  const pub = publicClient();
  const all = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "allKeepers" });
  const rows = [];
  for (const evm of all) {
    const info = await pub.readContract({ address: d.casaKeepers, abi: casaKeepersAbi, functionName: "keeperOf", args: [evm] });
    const cosmos = cosmosOf(evm);
    let cardValid = false;
    let kemMatches = false;
    const name = cardNames().find((n) => { try { return readCard(n).address === cosmos; } catch { return false; } });
    if (name) {
      try {
        await verifyKeeperCard(readCard(name), { address: cosmos, expectedKemKeyHash: info.kemKeyHash });
        cardValid = kemMatches = true;
      } catch {}
    }
    rows.push({ name: name ?? "?", address: evm, bond: `${formatEther(info.bond)} QOR`, active: info.active && info.exitRequestedAt === 0n, kemMatches, cardValid });
  }
  values.json ? out(rows) : console.table(rows);
}

async function cmdPlanCreate() {
  const d = deployments();
  const id = await owner();
  const src = loadBtcKey("owner-source");
  const harbor = loadBtcKey("owner-harbor");
  const names = values.keepers!.split(",").map((s) => s.trim());
  const threshold = Number(values.threshold);
  const policy = POLICIES[values.policy!];
  if (policy === undefined) throw new Error("--policy monitor|approval|preauth");
  const triggerNames = values.triggers!.split(",").map((t) => t.trim().toUpperCase()) as TriggerName[];
  for (const t of triggerNames) if (!(t in TRIGGER)) throw new Error(`unknown trigger ${t}`);
  const triggers = triggerMask(triggerNames);
  const fee = parseEther(values.fee!);
  if (fee < parseEther("0.5") * BigInt(threshold)) throw new Error(`--fee must be at least ${0.5 * threshold} QOR (0.5 × threshold)`);

  const h = await checkHarbor(harbor.address, [src.address], esplora);
  if (!h.ok) throw new Error(`harbor refused: ${h.reasons.join("; ")}`);
  const scan = await scanAddress(src.address, esplora);
  const utxos = scan.utxos.filter((u) => u.value >= 294n);
  if (utxos.length === 0) throw new Error(`no spendable UTXOs at ${src.address}; fund it from a signet faucet`);
  if (triggers & TRIGGER.RUNG) {
    const rungAddr = await publicClient().readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [BigInt(values.rung!)] });
    if (/^0x0+$/.test(rungAddr)) throw new Error(`rung ${values.rung} doesn't exist`);
  }

  const keepers = await resolveKeepers(names);
  const plan = await buildPlan({
    owner: id.evm, utxos, srcKey: src.key, harbor: harbor.address, keepers: keepers.map((k) => k.target),
    threshold, policy, triggers, heartbeatPeriod: parseDuration(values.heartbeat!), rungId: triggers & TRIGGER.RUNG ? BigInt(values.rung!) : 0n,
  });
  console.log(`planId ${plan.planId}`);
  console.log(`  ${utxos.length} UTXO(s), ${utxos.reduce((s, u) => s + u.value, 0n)} sats → ${harbor.address}`);
  console.log(`  bundle ${plan.sizes.bundleBytes} B, envelopes ${plan.sizes.envelopeBytes.join("/")} B, outputsCommitment ${plan.params.outputsCommitment}`);

  const { hash } = await sendEvm(
    id,
    { address: d.casaPlans, abi: casaPlansAbi, functionName: "createPlan", args: [plan.params as never, plan.bundleCiphertext, plan.envelopes], value: fee },
    ownerWindow(d, fee),
  );
  savePlan({
    planId: plan.planId, salt: plan.salt, txHash: hash, createdAt: new Date().toISOString(), source: src.address, harbor: harbor.address,
    outpoints: utxos.map((u) => ({ txid: u.txid, vout: u.vout, value: u.value.toString() })), keepers: keepers.map((k) => ({ name: k.name, evm: k.target.evm })),
    threshold, policy: values.policy!, triggers: triggerNames, rungId: values.rung!, demo: values.demo!,
  });
  console.log(`  createPlan ${explorerTx(hash)}`);
}

async function cmdPlanStatus(planId: Hex) {
  const d = deployments();
  const pl = await getPlan(d, planId);
  if (pl.state === PlanState.NONE) throw new Error("unknown plan");
  const rec = loadPlanRecord(planId);
  const posted = await postedShares(d, planId, BigInt(d.deployedAtBlock));
  out({
    planId, state: pl.stateName, policy: pl.policyName, triggers: pl.triggers, threshold: pl.threshold,
    sharesPosted: pl.sharesPosted, postedBy: [...posted.keys()].sort(), triggerKind: pl.triggerKind, releaseNotBefore: pl.releaseNotBefore,
    lastHeartbeat: new Date(Number(pl.lastHeartbeat) * 1000).toISOString(), feesHeld: `${formatEther(pl.feesHeld)} QOR`,
    keepers: pl.keepers, rung: pl.rung, harbor: rec?.harbor, outputsCommitment: pl.outputsCommitment,
  });
}

const ACTIONS = { heartbeat: "HEARTBEAT", panic: "PANIC", approve: "APPROVE", cancel: "CANCEL" } as const;

async function cmdOwnerAction(cmd: keyof typeof ACTIONS, planId: Hex) {
  const d = deployments();
  const id = await owner();
  const pl = await getPlan(d, planId);
  if (pl.owner.toLowerCase() !== id.evm.toLowerCase()) throw new Error("this plan belongs to another owner");
  if (cmd === "cancel") {
    const colluders = pl.threshold - pl.sharesPosted;
    console.log(
      `WARNING: cancelling stops honest keepers, but the pre-signed transaction stays valid. ` +
        `${colluders} colluding keeper(s) could still send these coins to the harbor. To invalidate it, run: casa revoke ${planId}`,
    );
  }
  if (cmd === "panic" || cmd === "cancel") requireYes(cmd);
  const message = (await publicClient().readContract({
    address: d.casaPlans, abi: casaPlansAbi, functionName: "ownerMessageFor", args: [stringToHex(ACTIONS[cmd]), planId],
  })) as Hex;
  const sig = pqSign(id, message);
  console.log(`message ${message}`);
  console.log(`ML-DSA-87 signature ${(sig.length - 2) / 2} bytes`);
  const { hash } = await sendEvm(id, { address: d.casaPlans, abi: casaPlansAbi, functionName: cmd, args: [planId, sig] }, ownerWindow(d));
  console.log(`${cmd} ${explorerTx(hash)}`);
}

/** Permissionless triggers (§6.4): missed heartbeat, or a broken Coalmine rung under the plan's policy. */
async function cmdTrigger(planId: Hex) {
  const d = deployments();
  const id = await owner();
  const pl = await getPlan(d, planId);
  const pub = publicClient();
  const expired = await pub.readContract({ address: d.casaPlans, abi: casaPlansAbi, functionName: "isExpired", args: [planId] });
  const broken = pl.rungId > 0n && /^0x0+$/.test(pl.rung) === false
    ? await pub.readContract({ address: pl.rung, abi: coalmineRungAbi, functionName: "isBroken", args: [pl.rungId] })
    : false;
  const fn = expired ? "triggerByHeartbeat" : broken ? "onRungBroken" : null;
  if (!fn) {
    console.log(`nothing to trigger: heartbeat ${expired ? "expired" : "fresh"}, rung ${broken ? "broken" : "intact"}`);
    return;
  }
  const { hash } = await sendEvm(id, { address: d.casaPlans, abi: casaPlansAbi, functionName: fn, args: [planId] }, ownerWindow(d));
  const after = await getPlan(d, planId);
  console.log(`${fn} ${explorerTx(hash)} → ${after.stateName}${after.state === PlanState.TRIGGERED ? `, releaseNotBefore block ${after.releaseNotBefore}` : ""}`);
}

async function cmdRevoke(planId: Hex) {
  const rec = loadPlanRecord(planId);
  if (!rec) throw new Error(`no local record for ${planId}; revoke needs the plan's source outpoints`);
  const src = loadBtcKey("owner-source");
  const current = await addressUtxos(src.address, esplora);
  const live = current.filter((u) => rec.outpoints.some((o) => o.txid === u.txid && o.vout === u.vout));
  if (live.length === 0 || !(await inputsUnspent(live, esplora))) {
    console.log("nothing to revoke: the plan's source UTXOs are already spent");
    return;
  }
  const to = values.to ?? createBtcKey(`owner-revoked-${planId.slice(2, 10)}`).address;
  requireYes(`revoke: spend ${live.length} UTXO(s) to ${to}`);
  const rate = await recommendedFeeRate(esplora);
  const rev = buildRevocation({ utxos: live, srcKey: src.key, to, feeRateSatVb: rate });
  const txid = await broadcast(rev.txHex, esplora);
  console.log(`revocation ${mempoolTx(txid)}: ${rev.value} sats to ${to}. The pre-signed evacuation is invalid once this confirms.`);
}

async function cmdStatus() {
  const id = await owner();
  const [bal, pq, win] = await Promise.all([balanceUqor(id.cosmos), pqcRegistration(id), windowStatus(id)]);
  out({ ...describeIdentity(id), balance: fmtQor(bal), pqc: pq, window: win, plans: listPlanRecords().map((p) => p.planId) });
}

async function cmdRung() {
  const d = deployments();
  const pub = publicClient();
  const id = BigInt(values.rung!);
  const addr = await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [id] });
  const read = (fn: string) => pub.readContract({ address: addr, abi: coalmineRungAbi, functionName: fn as never });
  out({ rungId: id, address: addr, state: ["DEPLOYED", "ACTIVE", "BROKEN"][Number(await read("state"))], bits: await read("bits"), px: await read("px"), py: await read("py"), solver: await read("solver") });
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
  plan status <planId>
  heartbeat|approve <planId>
  panic|cancel <planId> --yes
  trigger <planId>            permissionless: missed heartbeat or broken rung (per policy)
  revoke <planId> [--to tb1…] --yes   spend the source UTXOs: the only real revocation
  rung [--rung 1]             Coalmine rung state`;

try {
  switch (cmd) {
    case "init": await cmdInit(); break;
    case "status": await cmdStatus(); break;
    case "register": await cmdRegister(); break;
    case "window": await cmdWindow(sub ?? "status"); break;
    case "scan": await cmdScan(); break;
    case "harbor": await cmdHarbor(); break;
    case "keepers": await cmdKeepers(); break;
    case "plan":
      if (sub === "create") await cmdPlanCreate();
      else if (sub === "status" && arg) await cmdPlanStatus(arg as Hex);
      else console.log(usage);
      break;
    case "heartbeat": case "panic": case "approve": case "cancel":
      if (!sub) throw new Error(`${cmd} <planId>`);
      await cmdOwnerAction(cmd, sub as Hex);
      break;
    case "trigger":
      if (!sub) throw new Error("trigger <planId>");
      await cmdTrigger(sub as Hex);
      break;
    case "revoke":
      if (!sub) throw new Error("revoke <planId>");
      await cmdRevoke(sub as Hex);
      break;
    case "rung": await cmdRung(); break;
    default: console.log(usage);
  }
} catch (err) {
  console.error(`error: ${(err as Error).message}`);
  process.exit(1);
}
