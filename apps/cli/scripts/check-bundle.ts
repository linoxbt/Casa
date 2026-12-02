// Fails if any secret derivable from the identity directory (mnemonics, WIFs, EVM private keys,
// ML-DSA-87 and QoreSeal secret keys, signet private keys) appears in the built preview output.
// build-preview.mjs runs it and fails the build on a hit. Prints file names only, never a secret.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "@casa/qore";
import { identitySecrets } from "./secrets.js";

const secrets = await identitySecrets();
// Scans .preview/out by default, or the directory given as the first argument.
const out = process.argv[2] ?? join(repoRoot(), "apps", "cli", ".preview", "out");
const files: string[] = [];
const walk = (p: string) => { for (const f of readdirSync(p)) { const q = join(p, f); statSync(q).isDirectory() ? walk(q) : files.push(q); } };
walk(out);
let hits = 0;
for (const f of files) {
  const t = readFileSync(f, "latin1");
  let found = 0;
  for (const s of secrets) if (t.includes(s)) found++;
  if (found) {
    hits += found;
    console.error(`SECRET FOUND in ${f} (${found} match${found > 1 ? "es" : ""})`);
  }
}
if (hits) process.exit(1);
console.log(`bundle clean: ${files.length} files checked against ${secrets.length} secret encodings`);
