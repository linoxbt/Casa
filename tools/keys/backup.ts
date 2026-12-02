// Bundles every identity and signet key file from the identity directory into one JSON file
// (mode 0600), plus the local plan records in <identityDir>/plans (the outpoints and harbor that
// `casa revoke` and `plan status` need once K is gone). The output holds private keys: keep it
// offline, never commit it.
//   pnpm --filter @casa/tools keys:backup <out.json>
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
const plansDir = join(dir, "plans");
const plans = existsSync(plansDir)
  ? Object.fromEntries(
      readdirSync(plansDir)
        .filter((f) => /^0x[0-9a-f]{64}\.json$/.test(f))
        .sort()
        .map((f) => [f, JSON.parse(readFileSync(join(plansDir, f), "utf8"))]),
    )
  : {};
// Which harbor key is current (`casa harbor new`); without it a restore would fall back to the
// original harbor, which may already have received coins.
const harborFile = join(dir, "harbor.current");
const harborCurrent = existsSync(harborFile) ? readFileSync(harborFile, "utf8").trim() : null;
if (harborCurrent !== null && !/^owner-harbor(-[0-9]{1,13})?$/.test(harborCurrent)) throw new Error("harbor.current is not a harbor label");
const bundle = {
  kind: "casa-keys-backup",
  version: 1,
  network: "testnet only: qorechain-diana + bitcoin signet. Never use these keys on mainnet.",
  createdAt: new Date().toISOString(),
  files,
  plans,
  harborCurrent,
};
writeFileSync(out, JSON.stringify(bundle, null, 2) + "\n", { mode: 0o600, flag: "wx" });
console.log(`wrote ${Object.keys(files).length} key file(s) and ${Object.keys(plans).length} plan record(s) to ${out}${harborCurrent ? `; current harbor ${harborCurrent}` : ""}`);
