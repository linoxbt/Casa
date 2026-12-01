import { useEffect, useState } from "react";
import { getToken, type FeedEvent } from "./api";

/** Live feed from GET /api/events (SSE), deduped by id, oldest first. */
export function useEvents() {
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    // The local server needs the token; the read-only preview ignores it.
    const es = new EventSource(getToken() ? `/api/events?token=${encodeURIComponent(getToken())}` : "/api/events");
    const seen = new Set<string>();
    es.onopen = () => setConnected(true);
    // The hosted preview ends each stream after ~25 s and the browser reconnects: only a closed
    // stream counts as offline.
    es.onerror = () => setConnected(es.readyState !== EventSource.CLOSED);
    es.onmessage = (m) => {
      const e = JSON.parse(m.data) as FeedEvent;
      if (seen.has(e.id)) return;
      seen.add(e.id);
      setEvents((xs) => [...xs, e].sort((a, b) => a.ts - b.ts));
    };
    return () => es.close();
  }, []);
  return { events, connected };
}
