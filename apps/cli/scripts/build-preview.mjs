// Builds the Vercel preview into apps/cli/.preview/out: dashboard static files + one bundled
// read-only function at api/index.mjs, then runs the secret scan (scripts/check-bundle.ts) and
// fails, deleting the output, if any secret from the identity directory is in it.
// Usage: node scripts/build-preview.mjs
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, statSync } from "node:fs";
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
    { key: "content-security-policy", value: "default-src 'self'; connect-src 'self' https://mempool.space; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" },
  ] }],
}, null, 2));
console.log(`built: api/index.mjs ${(statSync(join(out, "api", "index.mjs")).size / 1e6).toFixed(2)} MB`);

// S6: the harbor must not be baked into the preview (it's public only once a plan is released).
const config = JSON.parse(readFileSync(join(cli, ".preview", "config.json"), "utf8"));
if (config.signet?.harbor) {
  rmSync(out, { recursive: true, force: true });
  console.error("refusing: .preview/config.json has signet.harbor; regenerate it with scripts/preview-config.ts");
  process.exit(1);
}

// Secret scan: a hit (or a scan that can't run) fails the build and removes the output.
const tsx = join(root, "node_modules", ".bin", "tsx");
const scan = spawnSync(existsSync(tsx) ? tsx : "tsx", [join(here, "check-bundle.ts")], { cwd: cli, stdio: "inherit" });
if (scan.status !== 0) {
  rmSync(out, { recursive: true, force: true });
  console.error("build-preview: secret scan failed; output removed");
  process.exit(1);
}
