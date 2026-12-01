// Restores a keys:backup bundle into the identity directory. Refuses to overwrite existing files.
//   pnpm --filter @casa/tools keys:restore <backup.json>
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "@casa/qore";

const path = process.argv[2];
if (!path) throw new Error("usage: keys:restore <backup.json>");
const bundle = JSON.parse(readFileSync(path, "utf8"));
if (bundle.kind !== "casa-keys-backup" || bundle.version !== 1) throw new Error("not a casa-keys-backup v1 file");
const dir = loadConfig().identityDir;
if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
chmodSync(dir, 0o700);
let restored = 0;
for (const [name, content] of Object.entries(bundle.files as Record<string, unknown>)) {
  if (!/^[a-z0-9-]+\.json$/.test(name)) throw new Error(`bad file name in bundle: ${name}`);
  const target = join(dir, name);
  if (existsSync(target)) {
    console.log(`  skip ${name} (exists)`);
    continue;
  }
  writeFileSync(target, JSON.stringify(content, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  restored++;
}
console.log(`restored ${restored} key file(s) into ${dir}`);
