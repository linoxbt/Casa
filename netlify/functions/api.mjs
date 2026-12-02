// Netlify function serving the read-only preview API at /api/*.
// The handler is bundled by `node apps/cli/scripts/build-netlify.mjs` (run by the build in netlify.toml).
import handler from "../../apps/cli/.netlify-build/api-core.mjs";

export default handler;

export const config = {
  path: "/api/*",
};
