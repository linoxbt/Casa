import { useEffect, useState } from "react";
import { getToken, type FeedEvent } from "./api";

const OFFLINE_AFTER_MS = 5000;

/** Live feed from GET /api/events (SSE), deduped by id, oldest first. */
export function useEvents() {
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const seen = new Set<string>();
    let es: EventSource | null = null;
    let offline: ReturnType<typeof setTimeout> | undefined;
    let reopen: ReturnType<typeof setTimeout> | undefined;
    let backoff = 5000;
    let stopped = false;

    const open = () => {
      // The local server needs the token; the read-only preview ignores it.
      const t = getToken();
      es = new EventSource(t ? `/api/events?token=${encodeURIComponent(t)}` : "/api/events");
      es.onopen = () => { clearTimeout(offline); offline = undefined; backoff = 5000; setConnected(true); };
      // The hosted preview ends each stream after ~25 s and the browser reconnects by itself. Only a
      // stream that stays down for 5 s counts as offline; a closed stream is reopened with backoff.
      es.onerror = () => {
        if (!offline) offline = setTimeout(() => setConnected(false), OFFLINE_AFTER_MS);
        if (es?.readyState === EventSource.CLOSED) {
          es.close();
          if (!stopped) { reopen = setTimeout(open, backoff); backoff = Math.min(backoff * 2, 60_000); }
        }
      };
      es.onmessage = (m) => {
        let e: FeedEvent;
        try { e = JSON.parse(m.data) as FeedEvent; } catch { return; }
        if (!e || typeof e.id !== "string" || seen.has(e.id)) return;
        seen.add(e.id);
        setEvents((xs) => [...xs, e].sort((a, b) => a.ts - b.ts));
      };
    };
    open();
    return () => { stopped = true; clearTimeout(offline); clearTimeout(reopen); es?.close(); };
  }, []);
  return { events, connected };
}
