// casa serve (spec §10.2, App. D): the dashboard's local API. Binds 127.0.0.1 only, requires a
// random bearer token printed once at startup, checks the Host header, and never returns secrets.
// Also serves the built dashboard (apps/web/dist) on the same origin.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import type { Hex } from "viem";
import { repoRoot } from "@casa/qore";
import * as O from "./owner.js";
import { isActionName } from "./chain.js";
import { AppError, errorBody, toAppError } from "./errors.js";
import { EventHub } from "./events.js";
import { optionalMessageHex } from "./validate.js";

export const MAX_BODY_BYTES = 64 * 1024;

export const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; connect-src 'self' https://mempool.space; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
};

const toJson = (body: unknown) => JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(toJson(body));
};
const fail = (res: ServerResponse, e: AppError) => json(res, e.status, errorBody(e));

/** Reads a JSON body of at most MAX_BODY_BYTES. An empty body is {}. */
async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > MAX_BODY_BYTES) throw new AppError("BAD_REQUEST", `body over ${MAX_BODY_BYTES} bytes`, undefined, 413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new AppError("BAD_REQUEST", `body over ${MAX_BODY_BYTES} bytes`, undefined, 413);
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new AppError("BAD_REQUEST", "body must be JSON"); }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new AppError("BAD_REQUEST", "body must be a JSON object");
  return parsed as Record<string, unknown>;
}

const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".ico": "image/x-icon" };

/** The owner operations the API calls (injectable for tests). */
export type LocalOps = Pick<typeof O, "identity" | "exposure" | "harborCheck" | "keepers" | "coalmine" | "plans" | "createPlan" | "planView" | "prepareAction" | "ownerAction" | "revoke">;

export interface LocalHandlerOptions {
  token: string;
  port: number;
  hub?: EventHub | null;
  ops?: Partial<LocalOps>;
  webDir?: string;
}

const PLAN_ROUTE = /^\/api\/plans\/(0x[0-9a-fA-F]{64})(?:\/([a-z]+))?$/;

export function createLocalHandler(opts: LocalHandlerOptions) {
  const ops: LocalOps = { ...O, ...(opts.ops ?? {}) } as LocalOps;
  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);
  const web = normalize(opts.webDir ?? join(repoRoot(), "apps", "web", "dist"));
  const tokenBuf = Buffer.from(opts.token);

  const authed = (req: IncomingMessage, url: URL) => {
    const header = req.headers.authorization;
    let given = "";
    if (typeof header === "string" && header.startsWith("Bearer ")) given = header.slice(7);
    else if (header === undefined && url.pathname === "/api/events") given = url.searchParams.get("token") ?? ""; // EventSource can't set headers
    const a = Buffer.from(given);
    return a.length === tokenBuf.length && timingSafeEqual(a, tokenBuf);
  };

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    try {
      // DNS-rebinding guard: only our own origin may talk to the API.
      if (!allowedHosts.has(String(req.headers.host ?? ""))) {
        return fail(res, new AppError("BAD_REQUEST", `misdirected request: Host must be 127.0.0.1:${opts.port} or localhost:${opts.port}`, undefined, 421));
      }
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;
      const method = req.method ?? "GET";

      if (!path.startsWith("/api/")) {
        if (method !== "GET" && method !== "HEAD") return fail(res, new AppError("BAD_REQUEST", "method not allowed", undefined, 405));
        if (!existsSync(web)) return fail(res, new AppError("BAD_REQUEST", "dashboard not built: pnpm --filter @casa/web build", undefined, 404));
        const file = normalize(join(web, path === "/" ? "index.html" : path));
        const target = file.startsWith(web + sep) && existsSync(file) && statSync(file).isFile() ? file : join(web, "index.html");
        res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
        return res.end(method === "HEAD" ? undefined : readFileSync(target));
      }
      if (path === "/api/mode") return json(res, 200, { readOnly: false });
      if (!authed(req, url)) return fail(res, new AppError("UNAUTHORIZED", "missing or wrong bearer token (Authorization: Bearer <token>)"));

      if (path === "/api/events" && method === "GET") {
        if (!opts.hub) return fail(res, new AppError("INTERNAL", "event feed not running", undefined, 503));
        const hub = opts.hub;
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
        hub.backlog().forEach(send);
        const off = hub.subscribe(send);
        const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
        res.on("close", () => { off(); clearInterval(ping); });
        return;
      }
      if (method === "GET") {
        if (path === "/api/identity") return json(res, 200, await ops.identity());
        if (path === "/api/exposure") return json(res, 200, await ops.exposure(url.searchParams.get("address") ?? undefined));
        if (path === "/api/harbor") return json(res, 200, await ops.harborCheck(url.searchParams.get("address") ?? undefined));
        if (path === "/api/keepers") return json(res, 200, await ops.keepers());
        if (path === "/api/coalmine") return json(res, 200, await ops.coalmine());
        if (path === "/api/plans") return json(res, 200, ops.plans());
      }
      if (path === "/api/plans" && method === "POST") {
        return json(res, 200, await ops.createPlan(await body(req))); // validated (400 BAD_REQUEST) before anything else
      }
      const m = PLAN_ROUTE.exec(path);
      if (m) {
        const planId = m[1]!.toLowerCase() as Hex;
        const action = m[2];
        if (action === undefined && method === "GET") return json(res, 200, await ops.planView(planId));
        if (action === "message" && method === "GET") {
          const a = (url.searchParams.get("action") ?? "panic").toLowerCase();
          if (!isActionName(a)) return fail(res, new AppError("BAD_REQUEST", "action must be panic|approve|cancel|heartbeat"));
          return json(res, 200, await ops.prepareAction(a, planId));
        }
        if (method === "POST" && action !== undefined && (isActionName(action) || action === "revoke")) {
          const b = await body(req);
          if (["panic", "cancel", "revoke"].includes(action) && b.confirm !== true) return fail(res, new AppError("BAD_REQUEST", `${action} needs { "confirm": true }`));
          if (action === "revoke") {
            if (b.to !== undefined && typeof b.to !== "string") return fail(res, new AppError("BAD_REQUEST", "to must be a signet address"));
            return json(res, 200, await ops.revoke(planId, b.to as string | undefined));
          }
          const expectMessageHex = optionalMessageHex(b.messageHex);
          return json(res, 200, await ops.ownerAction(action as O.ActionName, planId, { expectMessageHex }));
        }
      }
      return fail(res, new AppError("BAD_REQUEST", `no route ${method} ${path}`, undefined, 404));
    } catch (err) {
      const e = toAppError(err);
      if (e.code === "INTERNAL") console.error(`casa serve: ${req.method} ${req.url?.split("?")[0]}: ${e.message}`);
      if (!res.headersSent) return fail(res, e);
      res.end();
    }
  };
}

export async function serve(port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError("BAD_REQUEST", "port must be 1..65535");
  const token = randomBytes(24).toString("hex");
  const hub = new EventHub({ d: O.deployments() });
  await hub.start();
  const server = createServer(createLocalHandler({ token, port, hub }));
  server.listen(port, "127.0.0.1", () => {
    console.log(`casa serve: http://127.0.0.1:${port}  (bound to 127.0.0.1 only)`);
    console.log(`bearer token (shown once): ${token}`);
  });
}
