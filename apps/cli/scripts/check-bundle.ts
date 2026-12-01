// Fails if any mnemonic or WIF from the identity directory appears in the built preview output.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, repoRoot } from "@casa/qore";

const dir = loadConfig().identityDir;
const secrets = readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => {
  const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
  return [j.mnemonic, j.wif].filter((x): x is string => typeof x === "string" && x.length > 0);
});
const out = join(repoRoot(), "apps", "cli", ".preview", "out");
const files: string[] = [];
const walk = (p: string) => { for (const f of readdirSync(p)) { const q = join(p, f); statSync(q).isDirectory() ? walk(q) : files.push(q); } };
walk(out);
let hits = 0;
for (const f of files) {
  const t = readFileSync(f, "latin1");
  for (const s of secrets) if (t.includes(s)) { hits++; console.error(`SECRET FOUND in ${f}`); }
}
if (hits) process.exit(1);
console.log(`bundle clean: ${files.length} files checked against ${secrets.length} secrets`);
