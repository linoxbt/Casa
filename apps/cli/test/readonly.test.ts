import { describe, expect, it, vi } from "vitest";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDeploymentsFile } from "@casa/qore";
import { _cacheSize, cached, createReadOnlyHandler, type PreviewConfig } from "../src/readonly.js";
import { EventHub } from "../src/events.js";

const cfg: PreviewConfig = {
  deployments: loadDeploymentsFile(),
  cards: {},
  owner: { evm: "0x411e09928a9eb23F2f9Df0Dda4de71C9FA93CE5d", cosmos: "qor1gy0qny52n6er7tua7rw6fhn3e8af8njalm0xcy" },
  signet: { source: "tb1q7s5jscv82kqlemp5gjhxs7qus2cnz75xujhjrf" },
};

async function hit(method: string, path: string): Promise<{ status: number; json: any; headers: Record<string, unknown> }> {
  const server = createServer(createReadOnlyHandler(cfg));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  try {
    return await new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method, path, headers: { "content-type": "application/json" } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(Buffer.concat(chunks).toString() || "null"), headers: res.headers }));
      });
      req.on("error", reject);
      if (method !== "GET") req.write("{}");
      req.end();
    });
  } finally {
    server.close();
  }
}

describe("read-only preview", () => {
  it("refuses every write with 403 READ_ONLY", async () => {
    for (const [m, p] of [["POST", "/api/plans"], ["POST", `/api/plans/0x${"11".repeat(32)}/panic`], ["POST", `/api/plans/0x${"11".repeat(32)}/revoke`], ["PUT", "/api/identity"], ["DELETE", "/api/plans"]]) {
      const r = await hit(m!, p!);
      expect(r.status).toBe(403);
      expect(r.json.error.code).toBe("READ_ONLY");
      expect(r.headers["cache-control"]).toBe("no-store");
    }
  });

  it("validates the exposure address before fetching (400)", async () => {
    for (const a of ["bad", "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", "tb1q%2F..%2F"]) {
      const r = await hit("GET", `/api/exposure?address=${a}`);
      expect(r.status).toBe(400);
      expect(r.json.error.code).toBe("BAD_REQUEST");
    }
  });

  it("keeps the harbor private", async () => {
    const r = await hit("GET", "/api/harbor");
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.json)).not.toMatch(/tb1q/);
  });
});

describe("cached()", () => {
  it("shares one in-flight promise", async () => {
    const fn = vi.fn(() => new Promise<number>((r) => setTimeout(() => r(42), 20)));
    const [a, b] = await Promise.all([cached("sf", 1000, fn), cached("sf", 1000, fn)]);
    expect([a, b]).toEqual([42, 42]);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("caches failures briefly", async () => {
    const fn = vi.fn(async () => { throw new Error("upstream down"); });
    await expect(cached("fail", 60_000, fn)).rejects.toThrow("upstream down");
    await expect(cached("fail", 60_000, fn)).rejects.toThrow("upstream down");
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("is capped", async () => {
    for (let i = 0; i < 300; i++) await cached(`k${i}`, 60_000, async () => i);
    expect(_cacheSize()).toBeLessThanOrEqual(200);
  });
});

describe("EventHub demo tail", () => {
  it("reads complete lines by byte offset and keeps a partial line for later", () => {
    const dir = mkdtempSync(join(tmpdir(), "casa-demo-"));
    const path = join(dir, "demo.jsonl");
    writeFileSync(path, "");
    const hub = new EventHub({ d: cfg.deployments, demoPath: path });
    const got: any[] = [];
    hub.subscribe((e) => got.push(e));
    const tail = () => (hub as any).tailDemo();
    appendFileSync(path, `${JSON.stringify({ id: "demo:1", type: "Attack", ts: 1, data: { note: "é€ multibyte" } })}\n{"id":"demo:2","ty`);
    tail();
    expect(got.map((e) => e.id)).toEqual(["demo:1"]);
    expect(got[0].data.note).toBe("é€ multibyte");
    appendFileSync(path, `pe":"Attack","ts":2,"data":{}}\n`);
    tail();
    expect(got.map((e) => e.id)).toEqual(["demo:1", "demo:2"]);
    expect(got.every((e) => e.demo === true && e.source === "demo")).toBe(true);
  });
});
