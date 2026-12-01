// Writes the PUBLIC config baked into the hosted read-only preview: deployments, keeper recipient
// cards, and the owner's and signet addresses. No mnemonic, WIF or private key is read into it.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadBtcKey } from "@casa/btc";
import { describeIdentity, loadConfig, loadDeploymentsFile, loadIdentity, repoRoot } from "@casa/qore";

const cfg = loadConfig();
mkdirSync(join(repoRoot(), "apps", "cli", ".preview"), { recursive: true });
const owner = describeIdentity(await loadIdentity("owner", "main"));
const cards = Object.fromEntries(
  readdirSync(cfg.cardsDir).filter((f) => f.endsWith(".json")).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(cfg.cardsDir, f), "utf8"))]),
);
const out = {
  deployments: loadDeploymentsFile(),
  cards,
  owner: { evm: owner.evm, cosmos: owner.cosmos },
  signet: { source: loadBtcKey("owner-source").address, harbor: loadBtcKey("owner-harbor").address },
};
const text = JSON.stringify(out, null, 2);
// 1. No field is named like a secret.
const keys: string[] = [];
JSON.stringify(out, (k, v) => { keys.push(k); return v; });
if (keys.some((k) => /mnemonic|wif|private|secret|seed/i.test(k))) throw new Error("refusing: secret-named field in preview config");
// 2. No actual secret from the identity directory appears anywhere in it.
const secrets = readdirSync(cfg.identityDir).filter((f) => f.endsWith(".json")).flatMap((f) => {
  const j = JSON.parse(readFileSync(join(cfg.identityDir, f), "utf8"));
  return [j.mnemonic, j.wif].filter((x): x is string => typeof x === "string" && x.length > 0);
});
for (const s of secrets) if (text.includes(s)) throw new Error("refusing: a secret from the identity directory is in the preview config");
writeFileSync(join(repoRoot(), "apps", "cli", ".preview", "secrets-check.txt"), `${secrets.length} secrets checked\n`, { flag: "w" });
const dir = join(repoRoot(), "apps", "cli", ".preview");
writeFileSync(join(dir, "config.json"), text + "\n");
console.log(`preview config: ${Object.keys(cards).length} cards, owner ${owner.evm}`);
