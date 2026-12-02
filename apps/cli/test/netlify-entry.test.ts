// The Netlify adapter: web Request in, web Response out, over the same read-only handler as Vercel.
// These routes answer without touching the network.
import { describe, expect, it } from "vitest";
import handler, { apiPath } from "../src/netlify-entry.js";

const base = "https://usecasa.netlify.app";

describe("netlify adapter", () => {
  it("maps function URLs back to /api paths", () => {
    expect(apiPath(new URL(`${base}/api/plans?x=1`))).toBe("/api/plans?x=1");
    expect(apiPath(new URL(`${base}/.netlify/functions/api/mode`))).toBe("/api/mode");
    expect(apiPath(new URL(`${base}/.netlify/functions/api`))).toBe("/api");
  });

  it("serves /api/mode as JSON with the security headers", async () => {
    const res = await handler(new Request(`${base}/api/mode`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.json()).toEqual({ readOnly: true });
  });

  it("answers HEAD with an empty body", async () => {
    const res = await handler(new Request(`${base}/api/mode`, { method: "HEAD" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("refuses writes: the preview is read-only", async () => {
    const res = await handler(new Request(`${base}/api/plans`, { method: "POST" }));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("READ_ONLY");
  });

  it("keeps the harbor private and 404s unknown routes", async () => {
    expect((await handler(new Request(`${base}/api/harbor`))).status).toBe(404);
    const res = await handler(new Request(`${base}/api/nope`));
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toContain("no route /api/nope");
  });

  it("rejects a malformed exposure address before any network call", async () => {
    const res = await handler(new Request(`${base}/api/exposure?address=not-an-address`));
    expect(res.status).toBe(400);
  });
});
