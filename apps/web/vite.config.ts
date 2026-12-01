import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev: proxy /api to `casa serve`. Production: `casa serve` serves dist/ on the same origin.
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", proxy: { "/api": "http://127.0.0.1:8787" } },
  build: { outDir: "dist", sourcemap: false },
});
