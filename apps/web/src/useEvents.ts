import { useEffect, useState } from "react";
import { getToken, type FeedEvent } from "./api";

/** Live feed from GET /api/events (SSE), deduped by id, oldest first. */
export function useEvents() {
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!getToken()) return;
    const es = new EventSource(`/api/events?token=${encodeURIComponent(getToken())}`);
    const seen = new Set<string>();
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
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
