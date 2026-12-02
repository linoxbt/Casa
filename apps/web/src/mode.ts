import { createContext, useContext } from "react";

/** True on the hosted preview: no keys on the server, every signing action is disabled. */
export const ReadOnlyContext = createContext(false);
export const useReadOnly = () => useContext(ReadOnlyContext);

/** `casa serve` binds to loopback; anything else is the hosted read-only preview. */
export const isLocalHost = () => ["127.0.0.1", "localhost", "::1", "[::1]"].includes(location.hostname);

/** GET /api/mode with a timeout. Throws when the API is unreachable or answers an error. */
export async function fetchMode(timeoutMs = 5000): Promise<{ readOnly: boolean }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch("/api/mode", { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const body = (await r.json()) as { readOnly?: unknown };
    return { readOnly: body.readOnly === true };
  } catch (e) {
    throw new Error(ctl.signal.aborted ? `no answer within ${timeoutMs / 1000} s` : (e as Error).message || "network error");
  } finally {
    clearTimeout(timer);
  }
}

export const READ_ONLY_NOTE =
  "Read-only preview: this server holds no keys. Plans are created and signed only in the local casa CLI.";
