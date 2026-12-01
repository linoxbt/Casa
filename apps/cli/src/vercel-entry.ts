// Entry for the hosted read-only preview (Vercel function). Config is public data only.
import config from "../.preview/config.json" with { type: "json" };
import { createReadOnlyHandler, type PreviewConfig } from "./readonly.js";

export default createReadOnlyHandler(config as unknown as PreviewConfig);
