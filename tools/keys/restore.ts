// Restores a keys:backup bundle into the identity directory, including plan records (plans/).
// Refuses to overwrite existing files.
//   pnpm --filter @casa/tools keys:restore <backup.json>
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "@casa/qore";

const path = process.argv[2];
if (!path) throw new Error("usage: keys:restore <backup.json>");
const bundle = JSON.parse(readFileSync(path, "utf8"));
if (bundle.kind !== "casa-keys-backup" || bundle.version !== 1) throw new Error("not a casa-keys-backup v1 file");
const dir = loadConfig().identityDir;
const ensureDir = (d: string) => {
  if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 });
  chmodSync(d, 0o700);
};
ensureDir(dir);

function restoreInto(target: string, entries: Record<string, unknown>, nameRe: RegExp): number {
  let n = 0;
  for (const [name, content] of Object.entries(entries)) {
    if (!nameRe.test(name)) throw new Error(`bad file name in bundle: ${name}`);
    const file = join(target, name);
    if (existsSync(file)) {
      console.log(`  skip ${name} (exists)`);
      continue;
    }
    writeFileSync(file, JSON.stringify(content, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    n++;
  }
  return n;
}

const restored = restoreInto(dir, (bundle.files ?? {}) as Record<string, unknown>, /^[a-z0-9-]+\.json$/);
let plans = 0;
if (bundle.plans && Object.keys(bundle.plans).length > 0) {
  const plansDir = join(dir, "plans");
  ensureDir(plansDir);
  plans = restoreInto(plansDir, bundle.plans as Record<string, unknown>, /^0x[0-9a-f]{64}\.json$/);
}
if (typeof bundle.harborCurrent === "string") {
  if (!/^owner-harbor(-[0-9]{1,13})?$/.test(bundle.harborCurrent)) throw new Error("bad harborCurrent in bundle");
  if (!(`btc-${bundle.harborCurrent}.json` in (bundle.files ?? {}))) throw new Error(`bundle names harbor ${bundle.harborCurrent} but has no key for it`);
  const f = join(dir, "harbor.current");
  if (existsSync(f)) console.log("  skip harbor.current (exists)");
  else writeFileSync(f, bundle.harborCurrent + "\n", { mode: 0o600, flag: "wx" });
}
console.log(`restored ${restored} key file(s) and ${plans} plan record(s) into ${dir}`);
