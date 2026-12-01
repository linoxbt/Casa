// Builds the Vercel preview into apps/cli/.preview/out: dashboard static files + one bundled
// read-only function at api/index.mjs. Usage: node scripts/build-preview.mjs
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "..");
const root = join(cli, "..", "..");
const out = join(cli, ".preview", "out");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "api"), { recursive: true });

const require = createRequire(import.meta.url);
await build({
  entryPoints: [join(cli, "src", "vercel-entry.ts")],
  outfile: join(out, "api", "index.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node20", minify: true, legalComments: "none",
  // Pure-JS secp256k1 instead of the WASM build: the preview never signs (spec §3.4 alternative).
  alias: { "tiny-secp256k1": require.resolve("@bitcoinerlab/secp256k1") },
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
cpSync(join(root, "apps", "web", "dist"), out, { recursive: true });
writeFileSync(join(out, "vercel.json"), JSON.stringify({
  rewrites: [{ source: "/api/:path*", destination: "/api/index" }],
  functions: { "api/index.mjs": { maxDuration: 30 } },
  headers: [{ source: "/(.*)", headers: [
    { key: "x-content-type-options", value: "nosniff" },
    { key: "referrer-policy", value: "no-referrer" },
    { key: "x-frame-options", value: "DENY" },
  ] }],
}, null, 2));
console.log(`built: api/index.mjs ${(statSync(join(out, "api", "index.mjs")).size / 1e6).toFixed(2)} MB`);
