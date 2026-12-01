import { createContext, useContext } from "react";

/** True on the hosted preview: no keys on the server, every signing action is disabled. */
export const ReadOnlyContext = createContext(false);
export const useReadOnly = () => useContext(ReadOnlyContext);

export async function fetchMode(): Promise<{ readOnly: boolean }> {
  try {
    const r = await fetch("/api/mode");
    if (r.ok) return (await r.json()) as { readOnly: boolean };
  } catch {}
  return { readOnly: false };
}

export const READ_ONLY_NOTE =
  "Read-only preview: this server holds no keys. Plans are created and signed only in the local casa CLI.";
