// casa serve (spec §10.2, App. D): the dashboard's local API. Binds 127.0.0.1 only, requires a
// random bearer token printed once at startup, and never returns secrets. Also serves the built
// dashboard (apps/web/dist) on the same origin.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import type { Hex } from "viem";
import { repoRoot } from "@casa/qore";
import * as O from "./owner.js";
import { EventHub } from "./events.js";

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
};
const fail = (res: ServerResponse, status: number, code: string, message: string, detail?: unknown) =>
  json(res, status, { error: { code, message, detail: detail ?? {} } });

function errorCode(err: unknown): { status: number; code: string } {
  if (err instanceof O.OwnerError) return { status: err.code === "BAD_REQUEST" ? 400 : 409, code: err.code };
  const m = String((err as Error)?.message ?? err);
  if (/no-pqc-key|PqcKey/.test(m)) return { status: 409, code: "PQC_KEY_MISSING" };
  if (/window|exhausted/i.test(m)) return { status: 409, code: "WINDOW_EXHAUSTED" };
  if (/429|rate/i.test(m)) return { status: 429, code: "RATE_LIMITED" };
  if (/revert/i.test(m)) return { status: 409, code: "CONTRACT_REVERT" };
  return { status: 500, code: "CONTRACT_REVERT" };
}

async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new O.OwnerError("BAD_REQUEST", "body must be JSON"); }
}

const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };

export async function serve(port: number) {
  const token = randomBytes(24).toString("hex");
  const hub = new EventHub({ d: O.deployments() });
  await hub.start();
  const web = join(repoRoot(), "apps", "web", "dist");

  const authed = (req: IncomingMessage, url: URL) => {
    const given = (req.headers.authorization ?? "").replace(/^Bearer /, "") || (url.pathname === "/api/events" ? url.searchParams.get("token") ?? "" : "");
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    try {
      if (!path.startsWith("/api/")) {
        if (!existsSync(web)) return fail(res, 404, "BAD_REQUEST", "dashboard not built: pnpm --filter @casa/web build");
        const file = normalize(join(web, path === "/" ? "index.html" : path));
        const target = file.startsWith(web) && existsSync(file) && statSync(file).isFile() ? file : join(web, "index.html");
        res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
        return res.end(readFileSync(target));
      }
      if (path === "/api/mode") return json(res, 200, { readOnly: false });
      if (!authed(req, url)) return fail(res, 401, "BAD_REQUEST", "missing or wrong bearer token");

      if (path === "/api/events" && req.method === "GET") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
        hub.backlog().forEach(send);
        const off = hub.subscribe(send);
        const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
        req.on("close", () => { off(); clearInterval(ping); });
        return;
      }
      if (path === "/api/identity" && req.method === "GET") return json(res, 200, await O.identity());
      if (path === "/api/exposure" && req.method === "GET") return json(res, 200, await O.exposure(url.searchParams.get("address") ?? undefined));
      if (path === "/api/harbor" && req.method === "GET") return json(res, 200, await O.harborCheck(url.searchParams.get("address") ?? undefined));
      if (path === "/api/keepers" && req.method === "GET") return json(res, 200, await O.keepers());
      if (path === "/api/coalmine" && req.method === "GET") return json(res, 200, await O.coalmine());
      if (path === "/api/plans" && req.method === "GET") return json(res, 200, O.plans());
      if (path === "/api/plans" && req.method === "POST") {
        const b = await body(req);
        if (!Array.isArray(b.keepers) || !b.threshold || !b.policy || !Array.isArray(b.triggers) || !b.feeQor) {
          return fail(res, 400, "BAD_REQUEST", "need keepers[], threshold, policy, triggers[], feeQor");
        }
        return json(res, 200, await O.createPlan({
          keepers: b.keepers, threshold: Number(b.threshold), policy: b.policy, triggers: b.triggers,
          heartbeatSeconds: b.heartbeatSeconds, rungId: b.rungId, feeQor: String(b.feeQor), demo: !!b.demoLabel,
        }));
      }
      const m = /^\/api\/plans\/(0x[0-9a-fA-F]{64})(?:\/(panic|approve|cancel|heartbeat|revoke|message))?$/.exec(path);
      if (m) {
        const planId = m[1] as Hex;
        const action = m[2];
        if (!action && req.method === "GET") return json(res, 200, await O.planView(planId));
        if (action === "message" && req.method === "GET") {
          const a = (url.searchParams.get("action") ?? "panic").toLowerCase() as O.ActionName;
          if (!(a in O.ACTIONS)) return fail(res, 400, "BAD_REQUEST", "action must be panic|approve|cancel|heartbeat");
          return json(res, 200, { action: a, messageHex: await O.actionMessage(a, planId), signatureBytes: 4627, warning: a === "cancel" ? await O.cancelWarning(planId) : undefined });
        }
        if (req.method === "POST" && action) {
          const b = await body(req);
          if (["panic", "cancel", "revoke"].includes(action) && b.confirm !== true) return fail(res, 400, "BAD_REQUEST", `${action} needs { "confirm": true }`);
          if (action === "revoke") return json(res, 200, await O.revoke(planId, b.to));
          return json(res, 200, await O.ownerAction(action as O.ActionName, planId));
        }
      }
      return fail(res, 404, "BAD_REQUEST", `no route ${req.method} ${path}`);
    } catch (err) {
      const { status, code } = errorCode(err);
      return fail(res, status, code, String((err as Error)?.message ?? err).slice(0, 500));
    }
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`casa serve: http://127.0.0.1:${port}  (bound to 127.0.0.1 only)`);
    console.log(`bearer token (shown once): ${token}`);
  });
}
