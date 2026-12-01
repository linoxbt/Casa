import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, getToken, setToken, short, type Identity } from "./api";
import { useEvents } from "./useEvents";
import { Chip, Copy, Button, inputCls } from "./components/ui";
import { Exposure } from "./screens/Exposure";
import { Plan } from "./screens/Plan";
import { Live } from "./screens/Live";

const SCREENS = [
  { key: "exposure", label: "Exposure", hot: "1" },
  { key: "plan", label: "Plan", hot: "2" },
  { key: "live", label: "Live", hot: "3" },
] as const;
type ScreenKey = (typeof SCREENS)[number]["key"];

function TokenGate({ onSet }: { onSet: () => void }) {
  const [t, setT] = useState("");
  return (
    <main className="mx-auto mt-24 max-w-md space-y-4 p-6">
      <h1 className="text-lg"><span className="text-accent">casa</span> · local dashboard</h1>
      <p className="font-sans text-sm text-muted">Paste the bearer token that <code className="font-mono">casa serve</code> printed. It stays in this tab only.</p>
      <form onSubmit={(e) => { e.preventDefault(); setToken(t); onSet(); }} className="flex gap-2">
        <input aria-label="bearer token" className={`${inputCls} flex-1`} value={t} onChange={(e) => setT(e.target.value)} placeholder="token" />
        <Button type="submit">Connect</Button>
      </form>
    </main>
  );
}

export function App() {
  const [ready, setReady] = useState(!!getToken());
  const [screen, setScreen] = useState<ScreenKey>(() => (location.hash.slice(1) as ScreenKey) || "exposure");
  const [planId, setPlanId] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select")) return;
      const s = SCREENS.find((x) => x.hot === e.key);
      if (s) setScreen(s.key);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { location.hash = screen; }, [screen]);

  if (!ready) return <TokenGate onSet={() => setReady(true)} />;
  return <Shell screen={screen} setScreen={setScreen} planId={planId} setPlanId={setPlanId} />;
}

function Shell(p: { screen: ScreenKey; setScreen: (s: ScreenKey) => void; planId: string | null; setPlanId: (id: string | null) => void }) {
  const id = useQuery({ queryKey: ["identity"], queryFn: () => api<Identity>("/api/identity"), refetchInterval: 15_000 });
  const { events, connected } = useEvents();
  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2 text-xs">
        <span className="text-base text-accent">casa</span>
        <Chip tone="warn">testnet</Chip>
        {id.data && (
          <>
            <span className="text-muted">owner</span>
            <span title={id.data.evm}>{short(id.data.evm)}</span>
            <Copy value={id.data.evm} />
            <Chip tone={id.data.pqc?.registered && id.data.pqc.matches ? "ok" : "muted"}>ML-DSA-87 {id.data.pqc?.registered ? "✓" : "not registered"}</Chip>
            <Chip tone={id.data.window?.live ? "accent" : "muted"}>
              window {id.data.window?.live ? `${Number(id.data.window.remainingBlocks).toLocaleString()} blocks / ${id.data.window.remainingTxs} tx` : "closed"}
            </Chip>
            <span className="text-muted">{id.data.balance}</span>
          </>
        )}
        <span className="ml-auto flex items-center gap-1.5" aria-live="polite">
          <span className={`inline-block h-2 w-2 ${connected ? "bg-ok" : "bg-danger"}`} aria-hidden />
          <span className="text-muted">{connected ? "live feed" : "feed offline"}</span>
        </span>
      </header>
      <div className="flex">
        <nav aria-label="screens" className="flex min-h-[calc(100vh-41px)] w-40 shrink-0 flex-col gap-1 border-r border-line p-3 text-sm">
          {SCREENS.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-current={p.screen === s.key ? "page" : undefined}
              onClick={() => p.setScreen(s.key)}
              className={`flex justify-between px-2 py-1.5 text-left ${p.screen === s.key ? "bg-surface2 text-accent" : "text-muted hover:text-text"}`}
            >
              {s.label}
              <kbd className="text-[10px] text-muted">{s.hot}</kbd>
            </button>
          ))}
        </nav>
        <main className="mx-auto w-full max-w-main p-6">
          {p.screen === "exposure" && <Exposure identity={id.data} />}
          {p.screen === "plan" && <Plan planId={p.planId} setPlanId={p.setPlanId} />}
          {p.screen === "live" && <Live events={events} planId={p.planId} />}
        </main>
      </div>
    </div>
  );
}
