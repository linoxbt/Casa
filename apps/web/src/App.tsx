import { useEffect, useState } from "react";
import { ReadOnlyContext, READ_ONLY_NOTE, fetchMode } from "./mode";
import { useQuery } from "@tanstack/react-query";
import { api, getToken, setToken, short, type Identity } from "./api";
import { useEvents } from "./useEvents";
import { Button, Copy, Display, Pill, inputCls } from "./components/ui";
import { CasaMark } from "./components/icons";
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
    <main className="mx-auto flex min-h-screen max-w-page flex-col justify-center px-6">
      <div className="mb-10 flex items-center gap-2 text-text"><CasaMark className="h-8 w-8" /><span className="text-[20px] font-medium tracking-display">casa</span></div>
      <Display>Your keys stay<br />in your terminal.</Display>
      <p className="mt-5 max-w-md text-[17px] text-muted">This dashboard only shows and asks. Every signature is made by <span className="font-mono text-text">casa serve</span> on this machine. Paste the token it printed once.</p>
      <form onSubmit={(e) => { e.preventDefault(); setToken(t); onSet(); }} className="mt-8 flex max-w-xl gap-2">
        <input aria-label="bearer token" className={`${inputCls} flex-1`} value={t} onChange={(e) => setT(e.target.value)} placeholder="bearer token" />
        <Button type="submit" tone="primary" arrow>Open Casa</Button>
      </form>
    </main>
  );
}

export function App() {
  const [ready, setReady] = useState(!!getToken());
  const [mode, setMode] = useState<{ readOnly: boolean } | null>(null);
  useEffect(() => { fetchMode().then(setMode); }, []);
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
  if (!mode) return null;
  if (!mode.readOnly && !ready) return <TokenGate onSet={() => setReady(true)} />;
  return (
    <ReadOnlyContext.Provider value={mode.readOnly}>
      <Shell screen={screen} setScreen={setScreen} planId={planId} setPlanId={setPlanId} readOnly={mode.readOnly} />
    </ReadOnlyContext.Provider>
  );
}

function Shell(p: { screen: ScreenKey; setScreen: (s: ScreenKey) => void; planId: string | null; setPlanId: (id: string | null) => void; readOnly: boolean }) {
  const id = useQuery({ queryKey: ["identity"], queryFn: () => api<Identity>("/api/identity"), refetchInterval: 15_000 });
  const { events, connected } = useEvents();
  const pqOk = id.data?.pqc?.registered && id.data.pqc.matches;
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-page items-center justify-between gap-4 px-6 pt-7">
        <div className="flex items-center gap-1.5 text-text"><CasaMark className="h-7 w-7" /><span className="text-[18px] font-medium tracking-display">casa</span></div>
        <nav aria-label="screens" className="flex items-center gap-7 text-[15px]">
          {SCREENS.map((s) => (
            <button key={s.key} type="button" aria-current={p.screen === s.key ? "page" : undefined} onClick={() => p.setScreen(s.key)}
              className={`transition ${p.screen === s.key ? "text-text" : "text-muted hover:text-text"}`} title={`shortcut ${s.hot}`}>
              {s.label}
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Pill tone="warn">Testnet</Pill>
          {id.data && (
            <span className="inline-flex items-center gap-2 rounded-full border border-moss bg-[#0f140b] px-4 py-2 font-mono text-[13px] text-text" title={id.data.evm}>
              {short(id.data.evm, 4)}
              <span className={`inline-block h-1.5 w-1.5 rounded-full ${connected ? "bg-lime" : "bg-danger"}`} aria-label={connected ? "live feed connected" : "live feed offline"} />
            </span>
          )}
        </div>
      </header>
      {p.readOnly && (
        <div className="mx-auto mt-5 max-w-page px-6">
          <div className="flex flex-wrap items-center gap-3 rounded-panel border border-moss bg-[#0f140b] px-4 py-2.5 text-[13px] text-text">
            <Pill tone="lime">Read-only preview</Pill>
            <span className="text-muted">{READ_ONLY_NOTE} Live data from the qorechain-diana testnet and Bitcoin signet.</span>
          </div>
        </div>
      )}
      {id.data && (
        <div className="mx-auto mt-3 flex max-w-page flex-wrap items-center gap-x-5 gap-y-1 px-6 font-mono text-[12px] text-dim">
          <span className={pqOk ? "text-lime" : ""}>ML-DSA-87 {pqOk ? "registered" : id.data.pqc?.registered ? "key mismatch" : "not registered yet"}</span>
          <span>window {id.data.window?.live ? `${Number(id.data.window.remainingBlocks).toLocaleString()} blocks · ${id.data.window.remainingTxs} tx` : "closed"}</span>
          <span>{id.data.balance}</span>
          <span className="flex items-center gap-2">owner {id.data.cosmos.slice(0, 10)}…{id.data.cosmos.slice(-6)} <Copy value={id.data.evm} /></span>
        </div>
      )}
      <main className="mx-auto max-w-page px-6 pb-24 pt-14">
        {p.screen === "exposure" && <Exposure identity={id.data} />}
        {p.screen === "plan" && <Plan planId={p.planId} setPlanId={p.setPlanId} />}
        {p.screen === "live" && <Live events={events} planId={p.planId} />}
      </main>
      <footer className="mx-auto max-w-page px-6 pb-10 text-[12px] text-dim">
        Testnet only: qorechain-diana and Bitcoin signet. Not production-safe. The 40-bit Coalmine rung is a classical benchmark, not a quantum result.
      </footer>
    </div>
  );
}
