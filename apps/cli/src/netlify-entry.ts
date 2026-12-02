// Entry for the hosted read-only preview on Netlify (Functions API v2: web Request in, web Response out).
// It runs the same read-only handler as the Vercel preview through a small Node-style req/res adapter.
// Config is public data only (apps/cli/.preview/config.json, written by scripts/preview-config.ts).
import type { IncomingMessage, ServerResponse } from "node:http";
import previewConfig from "../.preview/config.json" with { type: "json" };
import { createReadOnlyHandler, type PreviewConfig } from "./readonly.js";

// Netlify allows 60 s per invocation; end each event stream well before that (EventSource reconnects).
const handle = createReadOnlyHandler(previewConfig as unknown as PreviewConfig, { sseBudgetMs: 45_000 });

/** Maps a Netlify function URL back to the /api/... path the handler routes on. */
export function apiPath(url: URL): string {
  const prefix = "/.netlify/functions/api";
  const path = url.pathname.startsWith(prefix) ? `/api${url.pathname.slice(prefix.length)}` : url.pathname;
  return path + url.search;
}

export default async function netlifyHandler(request: Request): Promise<Response> {
  const enc = new TextEncoder();
  const closeListeners: (() => void)[] = [];
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let ended = false;
  const fireClose = () => { while (closeListeners.length) closeListeners.shift()!(); };
  const body = new ReadableStream<Uint8Array>({
    start(c) { controller = c; },
    cancel() { ended = true; fireClose(); }, // the client went away
  });
  request.signal?.addEventListener("abort", () => { ended = true; fireClose(); });

  return new Promise<Response>((resolve) => {
    const res = {
      headersSent: false,
      writeHead(status: number, headers: Record<string, string> = {}) {
        if (res.headersSent) return res;
        res.headersSent = true;
        resolve(new Response(request.method === "HEAD" ? null : body, { status, headers }));
        return res;
      },
      write(chunk: string | Uint8Array) {
        if (!res.headersSent) res.writeHead(200);
        if (!ended) controller.enqueue(typeof chunk === "string" ? enc.encode(chunk) : chunk);
        return true;
      },
      end(chunk?: string | Uint8Array) {
        if (!res.headersSent) res.writeHead(200);
        if (chunk !== undefined && chunk !== null) res.write(chunk);
        if (!ended) { ended = true; controller.close(); }
        fireClose();
        return res;
      },
      on(event: string, fn: () => void) {
        if (event === "close") closeListeners.push(fn);
        return res;
      },
    };
    const req = {
      url: apiPath(new URL(request.url)),
      method: request.method,
      headers: Object.fromEntries(request.headers),
    };
    handle(req as unknown as IncomingMessage, res as unknown as ServerResponse).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: { code: "INTERNAL", message: "preview handler failed" } }));
      } else res.end();
    });
  });
}
