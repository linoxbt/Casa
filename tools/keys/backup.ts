// Bundles every identity and signet key file from the identity directory into one JSON file
// (mode 0600). The output holds private keys: keep it offline, never commit it.
//   pnpm --filter @casa/tools keys:backup <out.json>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "@casa/qore";

const out = process.argv[2];
if (!out) throw new Error("usage: keys:backup <out.json>");
const dir = loadConfig().identityDir;
const files = Object.fromEntries(
  readdirSync(dir)
    .filter((f) => /^[a-z0-9-]+\.json$/.test(f))
    .sort()
    .map((f) => [f, JSON.parse(readFileSync(join(dir, f), "utf8"))]),
);
const bundle = {
  kind: "casa-keys-backup",
  version: 1,
  network: "testnet only: qorechain-diana + bitcoin signet. Never use these keys on mainnet.",
  createdAt: new Date().toISOString(),
  files,
};
writeFileSync(out, JSON.stringify(bundle, null, 2) + "\n", { mode: 0o600, flag: "wx" });
console.log(`wrote ${Object.keys(files).length} key files to ${out}`);
