// Writes the PUBLIC config baked into the hosted read-only preview: deployments, keeper recipient
// cards, the owner's addresses and the signet SOURCE address. The harbor is left out (S6): it stays
// private until a plan is released, and then the preview reads it from the public bundle.
// No mnemonic, WIF or private key is read into it. Optional demo plan ids: CASA_DEMO_PLANS=0x…,0x…
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadBtcKey } from "@casa/btc";
import { decodeCasaLog, describeIdentity, eventTopic, loadConfig, loadDeploymentsFile, loadIdentity, publicClient, repoRoot } from "@casa/qore";
import { getLogsParallel } from "../src/chain.js";
import { identitySecrets } from "./secrets.js";

const cfg = loadConfig();
mkdirSync(join(repoRoot(), "apps", "cli", ".preview"), { recursive: true });
const owner = describeIdentity(await loadIdentity("owner", "main"));
const cards = Object.fromEntries(
  readdirSync(cfg.cardsDir).filter((f) => /^[a-z0-9-]{1,32}\.json$/.test(f)).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(cfg.cardsDir, f), "utf8"))]),
);
const demoPlans = (process.env.CASA_DEMO_PLANS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^0x[0-9a-f]{64}$/.test(s));
// Every harbor the owner has had (the original and the one named in harbor.current, `casa harbor new`).
const currentFile = join(cfg.identityDir, "harbor.current");
const currentLabel = existsSync(currentFile) ? readFileSync(currentFile, "utf8").trim() : "owner-harbor";
if (!/^owner-harbor(-[0-9]{1,13})?$/.test(currentLabel)) throw new Error("refusing: harbor.current is not a harbor label");
const harbors = [...new Set(["owner-harbor", currentLabel])].map((l) => loadBtcKey(l).address);
const deployments = loadDeploymentsFile();
// The owner's PlanCreated logs so far (public), so a cold preview instance only scans newer blocks.
const toBlock = await publicClient().getBlockNumber();
const ownerTopic = `0x${owner.evm.slice(2).toLowerCase().padStart(64, "0")}` as const;
const created = (await getLogsParallel({ address: deployments.casaPlans, fromBlock: BigInt(deployments.deployedAtBlock), toBlock, topics: [eventTopic("PlanCreated"), null, ownerTopic] }))
  .map(decodeCasaLog)
  .filter((e) => e?.name === "PlanCreated")
  .map((e) => ({ planId: e!.args.planId, owner: e!.args.owner, block: Number(e!.blockNumber), policy: Number(e!.args.policy), triggers: Number(e!.args.triggers) }));
const out = {
  deployments,
  cards,
  owner: { evm: owner.evm, cosmos: owner.cosmos },
  signet: { source: loadBtcKey("owner-source").address },
  demoPlans,
  planIndex: { toBlock: Number(toBlock), plans: created },
};
const text = JSON.stringify(out, null, 2);
// 1. No field is named like a secret.
const keys: string[] = [];
JSON.stringify(out, (k, v) => { keys.push(k); return v; });
if (keys.some((k) => /mnemonic|wif|private|secret|seed/i.test(k))) throw new Error("refusing: secret-named field in preview config");
// 2. No secret derivable from the identity directory appears anywhere in it.
const secrets = await identitySecrets();
for (const s of secrets) if (text.includes(s)) throw new Error("refusing: a secret from the identity directory is in the preview config");
// 3. The harbor isn't in it (S6).
for (const h of harbors) if (text.includes(h)) throw new Error("refusing: a harbor address is in the preview config");
writeFileSync(join(repoRoot(), "apps", "cli", ".preview", "secrets-check.txt"), `${secrets.length} secret encodings checked\n`, { flag: "w" });
const dir = join(repoRoot(), "apps", "cli", ".preview");
writeFileSync(join(dir, "config.json"), text + "\n");
console.log(`preview config: ${Object.keys(cards).length} cards, owner ${owner.evm}, ${demoPlans.length} demo plan(s)`);
