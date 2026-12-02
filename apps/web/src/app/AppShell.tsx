// The inner app: a collapsible sidebar (hamburger) with every page, a slim top bar, no footer.
import { useEffect, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UNAUTHORIZED_EVENT, api, checkToken, getToken, setToken, short, type Identity } from "../api";
import { ReadOnlyContext, READ_ONLY_NOTE, fetchMode, isLocalHost } from "../mode";
import { useEvents } from "../useEvents";
import { href, demoHref, type Page } from "../router";
import { Frame, type NavItem } from "../components/Frame";
import { Button, Pill, Spinner, inputCls } from "../components/ui";
import { CasaLogo, CasaMark, Canary, Doc, Gear, Grid, People, Play, Pulse, Scan } from "../components/icons";
import { Overview } from "./Overview";
import { Exposure } from "../screens/Exposure";
import { PlansPage } from "../screens/Plan";
import { Live } from "../screens/Live";
import { Keepers } from "./Keepers";
import { Coalmine } from "./Coalmine";
import { Settings } from "./Settings";

type Item = { page: Page; label: string; icon: ComponentType<{ className?: string }> };
const GROUPS: [string, Item[]][] = [
  ["Protect", [
    { page: "overview", label: "Overview", icon: Grid },
    { page: "exposure", label: "Exposure", icon: Scan },
    { page: "plans", label: "Plans", icon: Doc },
    { page: "live", label: "Live", icon: Pulse },
  ]],
  ["Network", [
    { page: "keepers", label: "Keepers", icon: People },
    { page: "coalmine", label: "Coalmine", icon: Canary },
  ]],
  ["Machine", [{ page: "settings", label: "Settings", icon: Gear }]],
];
const NAV: [string, NavItem[]][] = GROUPS.map(([g, xs]) => [g, xs.map((x) => ({ key: x.page, label: x.label, icon: x.icon, href: href(x.page) }))]);
const TITLE: Record<Page, string> = Object.fromEntries(GROUPS.flatMap(([, xs]) => xs).map((i) => [i.page, i.label])) as Record<Page, string>;

function TokenGate({ onSet, notice }: { onSet: () => void; notice?: string }) {
  const [t, setT] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!t.trim() || checking) return;
    setChecking(true); setError(null);
    const r = await checkToken(t);
    setChecking(false);
    if (r.ok) { setToken(t); onSet(); } else setError(r.message);
  };
  return (
    <main className="relative flex min-h-screen items-center justify-center px-6">
      <a href="#/" className="absolute left-6 top-6" aria-label="Casa home"><CasaLogo /></a>
      <div className="w-full max-w-[460px] rounded-[22px] border border-edge bg-card p-7 card-glow">
        <div>
          <CasaMark className="h-10 w-auto text-text" />
          <h1 className="mt-6 font-display text-[31px] font-medium leading-[1.05] tracking-display text-text">Your keys stay<br />in your terminal.</h1>
          <p className="mt-4 text-[14px] leading-relaxed text-ink/60">This app only shows and asks. Every signature is made by <span className="font-mono text-text">casa serve</span> on this machine. Paste the token it printed once.</p>
          {notice && <p role="status" className="mt-3 text-[13px] text-warn">{notice}</p>}
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-6 flex flex-col gap-3">
            <input aria-label="bearer token" type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus className={inputCls}
              value={t} onChange={(e) => { setT(e.target.value); setError(null); }} placeholder="bearer token" aria-invalid={!!error} aria-describedby={error ? "token-error" : undefined} />
            <Button type="submit" tone="primary" arrow className="justify-center" disabled={checking || !t.trim()}>{checking ? "Checking…" : "Open Casa"}</Button>
            {error && <p id="token-error" role="alert" className="text-[12px] text-danger">{error}</p>}
          </form>
        </div>
      </div>
    </main>
  );
}

type ModeState = { status: "loading" } | { status: "ok"; readOnly: boolean; apiDown?: boolean } | { status: "error"; message: string };

function Unreachable({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className="relative flex min-h-screen items-center justify-center px-6">
      <a href="#/" className="absolute left-6 top-6" aria-label="Casa home"><CasaLogo /></a>
      <div role="alert" className="w-full max-w-[460px] rounded-[22px] border border-edge bg-card p-7">
        <Pill tone="danger">API unreachable</Pill>
        <h1 className="mt-5 font-display text-[28px] font-medium leading-[1.08] tracking-display text-text">casa serve is not answering.</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-ink/60">Start it with <span className="font-mono text-text">casa serve</span> on this machine, then retry. <span className="font-mono text-[12px]">({message})</span></p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button tone="primary" arrow onClick={onRetry}>Retry</Button>
          <a href={demoHref("overview")} className="inline-flex items-center rounded-full border border-edge bg-white px-4 py-2 text-[14px] font-medium text-text hover:border-ink/25">Open the judges' demo</a>
        </div>
      </div>
    </main>
  );
}

export function AppRoot({ page, id, query }: { page: Page; id?: string; query?: URLSearchParams }) {
  const qc = useQueryClient();
  const [ready, setReady] = useState(!!getToken());
  const [notice, setNotice] = useState<string | undefined>();
  const [mode, setMode] = useState<ModeState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setMode({ status: "loading" });
    fetchMode().then(
      (m) => { if (live) setMode({ status: "ok", readOnly: m.readOnly }); },
      // Off loopback this is the hosted preview: never show the token gate there, fall back to read-only.
      (e: Error) => { if (live) setMode(isLocalHost() ? { status: "error", message: e.message } : { status: "ok", readOnly: true, apiDown: true }); },
    );
    return () => { live = false; };
  }, [attempt]);
  useEffect(() => {
    const on = () => { setReady(false); setNotice("casa serve refused the token (it changes on every restart). Paste the new one."); qc.clear(); };
    addEventListener(UNAUTHORIZED_EVENT, on);
    return () => removeEventListener(UNAUTHORIZED_EVENT, on);
  }, [qc]);
  useEffect(() => { document.title = `${TITLE[page]} · Casa`; }, [page]);
  const retry = () => setAttempt((a) => a + 1);
  if (mode.status === "loading") return (
    <div role="status" className="flex min-h-screen items-center justify-center gap-3 text-[14px] text-muted"><Spinner className="h-5 w-5 text-brass" />Connecting to Casa…</div>
  );
  if (mode.status === "error") return <Unreachable message={mode.message} onRetry={retry} />;
  if (!mode.readOnly && !ready) return <TokenGate notice={notice} onSet={() => { setReady(true); setNotice(undefined); }} />;
  return (
    <ReadOnlyContext.Provider value={mode.readOnly}>
      <Shell page={page} id={id} query={query} readOnly={mode.readOnly} apiDown={!!mode.apiDown} onRetry={retry} />
    </ReadOnlyContext.Provider>
  );
}

function Shell({ page, id, query, readOnly, apiDown, onRetry }: { page: Page; id?: string; query?: URLSearchParams; readOnly: boolean; apiDown: boolean; onRetry: () => void }) {
  const identity = useQuery({ queryKey: ["identity"], queryFn: () => api<Identity>("/api/identity"), refetchInterval: 15_000 });
  const { events, connected } = useEvents();
  const pqOk = identity.data?.pqc?.registered && identity.data.pqc.matches;
  return (
    <Frame
      groups={NAV}
      active={page}
      eyebrow="Casa"
      title={<>{TITLE[page]}{id ? <span className="text-ink/60"> / {id === "new" ? "New plan" : short(id, 4)}</span> : null}</>}
      mainKey={`${page}/${id ?? ""}`}
      sidebarCard={
        <a href={demoHref("overview")} className="mb-2 block rounded-xl bg-ink p-3.5 text-white transition hover:bg-black">
          <div className="flex items-center justify-between"><span className="text-[12px] font-medium">Judges' demo</span><Play className="h-4 w-4 text-gold" /></div>
          <div className="mt-1 text-[11px] leading-relaxed text-white/60">Real testnet runs, replayed step by step.</div>
        </a>
      }
      sidebarLinks={[{ label: "Judges' demo", href: demoHref("overview"), icon: Play, collapsedOnly: true }, { label: "Back to site", href: "#/" }]}
      headerRight={<>
        <span className="hidden sm:inline-flex"><Pill tone="warn">Testnet</Pill></span>
        {identity.data && <span className="hidden md:inline-flex"><Pill tone={pqOk ? "ok" : "muted"}>ML-DSA-87 {pqOk ? "✓" : "unregistered"}</Pill></span>}
        {identity.data && (
          <span className="inline-flex items-center gap-2 rounded-full bg-ink px-3.5 py-2 font-mono text-[11px] text-white md:text-[12px]" title={identity.data.evm}>
            {short(identity.data.evm, 4)}
            <span className={`inline-block h-1.5 w-1.5 rounded-full ${connected ? "bg-gold" : "bg-danger"}`} aria-label={connected ? "live feed connected" : "live feed offline"} />
          </span>
        )}
      </>}
      banner={readOnly ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 rounded-panel border border-seam/70 bg-shade/70 px-4 py-2.5 text-[12px]">
            <Pill tone="ok">Read-only preview</Pill>
            <span className="text-ink/60">{READ_ONLY_NOTE.replace(/^Read-only preview: t/, "T")}</span>
            <a href={demoHref("overview")} className="ml-auto font-medium text-ink underline decoration-ink/20 underline-offset-4 hover:decoration-ink">Open the judges' demo →</a>
          </div>
          {apiDown && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-panel border border-danger/30 bg-danger/[0.04] px-4 py-2.5 text-[12px]">
              <Pill tone="danger">API unreachable</Pill>
              <span className="text-ink/70">The preview API did not answer; chain data may be missing.</span>
              <button type="button" onClick={onRetry} className="ml-auto font-medium text-ink underline decoration-ink/20 underline-offset-4 hover:decoration-ink">Retry</button>
            </div>
          )}
        </div>
      ) : undefined}
    >
      {page === "overview" && <Overview identity={identity.data} events={events} />}
      {page === "exposure" && <Exposure identity={identity.data} />}
      {page === "plans" && <PlansPage id={id} query={query} />}
      {page === "live" && <Live events={events} planId={id ?? null} />}
      {page === "keepers" && <Keepers />}
      {page === "coalmine" && <Coalmine />}
      {page === "settings" && <Settings identity={identity.data} readOnly={readOnly} connected={connected} />}
    </Frame>
  );
}
