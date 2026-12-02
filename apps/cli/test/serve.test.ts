import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppError } from "../src/errors.js";
import { createLocalHandler, MAX_BODY_BYTES } from "../src/serve.js";

const token = "t".repeat(48);
const planId = `0x${"11".repeat(32)}`;
let server: Server;
let port: number;
const calls: { name: string; args: unknown[] }[] = [];

function call(opts: { method?: string; path: string; host?: string; auth?: string | null; body?: string }): Promise<{ status: number; headers: Record<string, unknown>; json: any }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: opts.host ?? `127.0.0.1:${port}` };
    if (opts.auth !== null) headers.authorization = opts.auth ?? `Bearer ${token}`;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    const req = request({ host: "127.0.0.1", port, method: opts.method ?? "GET", path: opts.path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json: any = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode!, headers: res.headers, json });
      });
    });
    req.on("error", (err) => ((err as NodeJS.ErrnoException).code === "ECONNRESET" || (err as NodeJS.ErrnoException).code === "EPIPE" ? undefined : reject(err)));
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

beforeAll(async () => {
  server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
  const web = mkdtempSync(join(tmpdir(), "casa-web-"));
  writeFileSync(join(web, "index.html"), "<!doctype html>");
  const rec = (name: string, v: unknown) => async (...args: unknown[]) => { calls.push({ name, args }); return v; };
  server.on("request", createLocalHandler({
    token, port, hub: null, webDir: web,
    ops: {
      identity: rec("identity", { ok: true }) as never,
      plans: (() => []) as never,
      prepareAction: rec("prepareAction", { messageHex: "0xabcd" }) as never,
      ownerAction: rec("ownerAction", { txHash: "0x1" }) as never,
      revoke: (async (id: string) => {
        if (id === `0x${"22".repeat(32)}`) throw new AppError("NOTHING_TO_REVOKE", "already spent");
        return { status: "broadcast", txid: "aa".repeat(32), inputs: [{ txid: "bb".repeat(32), vout: 0 }], link: "x" };
      }) as never,
    },
  }));
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("casa serve request handling", () => {
  it("refuses foreign Host headers with 421 and sends security headers on every response", async () => {
    for (const host of ["evil.example:80", `evil.example:${port}`, "127.0.0.1", `127.0.0.1:${port + 1}`]) {
      const r = await call({ path: "/api/identity", host });
      expect(r.status).toBe(421);
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
      expect(r.headers["x-frame-options"]).toBe("DENY");
      expect(r.headers["referrer-policy"]).toBe("no-referrer");
      expect(String(r.headers["content-security-policy"])).toContain("frame-ancestors 'none'");
    }
    expect((await call({ path: "/api/identity", host: `localhost:${port}` })).status).toBe(200);
    const page = await call({ path: "/", auth: null });
    expect(page.status).toBe(200);
    expect(page.headers["content-security-policy"]).toContain("connect-src 'self' https://mempool.space");
  });

  it("requires an exact `Bearer <token>`", async () => {
    for (const auth of [null, token, `bearer ${token}`, `Token ${token}`, "Bearer wrong", `Bearer ${token}x`]) {
      const r = await call({ path: "/api/identity", auth });
      expect(r.status).toBe(401);
      expect(r.json.error.code).toBe("UNAUTHORIZED");
    }
    expect((await call({ path: "/api/mode", auth: null })).status).toBe(200);
  });

  it("rejects a plan request with a path-traversal keeper name (400, nothing read)", async () => {
    const r = await call({ method: "POST", path: "/api/plans", body: JSON.stringify({ keepers: ["k1", "../../../etc/passwd"], threshold: 2, policy: "MONITOR", triggers: ["PANIC"], feeQor: "1" }) });
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe("BAD_REQUEST");
    expect(r.json.error.message).toMatch(/keepers\[1\]/);
  });

  it("caps the body at 64 KB", async () => {
    const r = await call({ method: "POST", path: "/api/plans", body: JSON.stringify({ pad: "x".repeat(MAX_BODY_BYTES) }) });
    expect(r.status).toBe(413);
  });

  it("only routes the four owner actions and revoke for POST; never 'message' or prototype keys", async () => {
    for (const a of ["message", "constructor", "toString", "hasOwnProperty"]) {
      const r = await call({ method: "POST", path: `/api/plans/${planId}/${a}`, body: JSON.stringify({ confirm: true }) });
      expect(r.status).toBe(404);
    }
    const r = await call({ path: `/api/plans/${planId}/message?action=constructor` });
    expect(r.status).toBe(400);
  });

  it("passes messageHex to the action and validates it", async () => {
    calls.length = 0;
    const ok = await call({ method: "POST", path: `/api/plans/${planId}/heartbeat`, body: JSON.stringify({ messageHex: "0xabcd" }) });
    expect(ok.status).toBe(200);
    expect(calls.at(-1)).toEqual({ name: "ownerAction", args: ["heartbeat", planId, { expectMessageHex: "0xabcd" }] });
    const bad = await call({ method: "POST", path: `/api/plans/${planId}/heartbeat`, body: JSON.stringify({ messageHex: "nothex" }) });
    expect(bad.status).toBe(400);
    const noConfirm = await call({ method: "POST", path: `/api/plans/${planId}/panic`, body: "{}" });
    expect(noConfirm.status).toBe(400);
  });

  it("revoke answers broadcast (200) or NOTHING_TO_REVOKE (409)", async () => {
    const r = await call({ method: "POST", path: `/api/plans/${planId}/revoke`, body: JSON.stringify({ confirm: true }) });
    expect(r.status).toBe(200);
    expect(r.json.status).toBe("broadcast");
    const none = await call({ method: "POST", path: `/api/plans/0x${"22".repeat(32)}/revoke`, body: JSON.stringify({ confirm: true }) });
    expect(none.status).toBe(409);
    expect(none.json.error.code).toBe("NOTHING_TO_REVOKE");
  });
});
