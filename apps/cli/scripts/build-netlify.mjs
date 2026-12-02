// Builds the read-only preview API for Netlify: bundles src/netlify-entry.ts (with the public
// .preview/config.json) into apps/cli/.netlify-build/api-core.mjs, which netlify/functions/api.mjs
// re-exports. Run after the web build; netlify.toml calls it. Usage: node scripts/build-netlify.mjs
//
// When an identity directory exists (a builder's machine), the bundle is scanned for every secret
// derivable from it and the build fails on a hit. Netlify's build machine has no identity files,
// so there is nothing there to leak and the scan is skipped.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "..");
const root = join(cli, "..", "..");
const out = join(cli, ".netlify-build");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// The harbor must not be baked into the preview (it's public only once a plan is released).
const config = JSON.parse(readFileSync(join(cli, ".preview", "config.json"), "utf8"));
if (config.signet?.harbor) {
  console.error("refusing: .preview/config.json has signet.harbor; regenerate it with scripts/preview-config.ts");
  process.exit(1);
}

const require = createRequire(import.meta.url);
await build({
  entryPoints: [join(cli, "src", "netlify-entry.ts")],
  outfile: join(out, "api-core.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node20", minify: true, legalComments: "none",
  // Pure-JS secp256k1 instead of the WASM build: the preview never signs, and WASM files aren't bundled.
  alias: { "tiny-secp256k1": require.resolve("@bitcoinerlab/secp256k1") },
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
console.log(`built: apps/cli/.netlify-build/api-core.mjs ${(statSync(join(out, "api-core.mjs")).size / 1e6).toFixed(2)} MB`);

const identityDir = (process.env.CASA_IDENTITY_DIR ?? join(homedir(), ".config", "casa")).replace(/^~(?=\/)/, homedir());
if (existsSync(identityDir)) {
  const tsx = join(root, "node_modules", ".bin", "tsx");
  const scan = spawnSync(existsSync(tsx) ? tsx : "tsx", [join(here, "check-bundle.ts"), out], { cwd: cli, stdio: "inherit" });
  if (scan.status !== 0) {
    rmSync(out, { recursive: true, force: true });
    console.error("build-netlify: secret scan failed; output removed");
    process.exit(1);
  }
} else {
  console.log("build-netlify: no identity directory on this machine, so no secrets to scan for");
}
