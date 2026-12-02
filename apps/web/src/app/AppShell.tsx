// The inner app: a collapsible sidebar (hamburger) with every page, a slim top bar, no footer.
import { useEffect, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, getToken, setToken, short, type Identity } from "../api";
import { ReadOnlyContext, READ_ONLY_NOTE, fetchMode } from "../mode";
import { useEvents } from "../useEvents";
import { href, demoHref, type Page } from "../router";
import { Frame, type NavItem } from "../components/Frame";
import { Button, Pill, inputCls } from "../components/ui";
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
const TITLE: Record<Page, string> = Object.fromEntries(GROUPS.flatMap(([, xs]) => xs).map((i) => [i.page, i.label])) as Record<Page, string>;

function TokenGate({ onSet }: { onSet: () => void }) {
  const [t, setT] = useState("");
  return (
    <main className="relative flex min-h-screen items-center justify-center px-6">
      <a href="#/" className="absolute left-6 top-6"><CasaLogo /></a>
      <div className="w-full max-w-[460px] rounded-[22px] border border-edge bg-card p-7 card-glow">
        <div>
          <CasaMark className="h-10 w-auto text-text" />
          <h1 className="mt-6 font-display text-[31px] font-medium leading-[1.05] tracking-display text-text">Your keys stay<br />in your terminal.</h1>
          <p className="mt-4 text-[14px] leading-relaxed text-ink/60">This app only shows and asks. Every signature is made by <span className="font-mono text-text">casa serve</span> on this machine. Paste the token it printed once.</p>
          <form onSubmit={(e) => { e.preventDefault(); if (t.trim()) { setToken(t); onSet(); } }} className="mt-6 flex flex-col gap-3">
            <input aria-label="bearer token" autoFocus className={inputCls} value={t} onChange={(e) => setT(e.target.value)} placeholder="bearer token" />
            <Button type="submit" tone="primary" arrow className="justify-center">Open Casa</Button>
          </form>
        </div>
      </div>
    </main>
  );
}

export function AppRoot({ page, id }: { page: Page; id?: string }) {
  const [ready, setReady] = useState(!!getToken());
  const [mode, setMode] = useState<{ readOnly: boolean } | null>(null);
  useEffect(() => { fetchMode().then(setMode); }, []);
  useEffect(() => { document.title = `${TITLE[page]} · Casa`; }, [page]);
  if (!mode) return null;
  if (!mode.readOnly && !ready) return <TokenGate onSet={() => setReady(true)} />;
  return (
    <ReadOnlyContext.Provider value={mode.readOnly}>
      <Shell page={page} id={id} readOnly={mode.readOnly} />
    </ReadOnlyContext.Provider>
  );
}

function Shell({ page, id, readOnly }: { page: Page; id?: string; readOnly: boolean }) {
  const identity = useQuery({ queryKey: ["identity"], queryFn: () => api<Identity>("/api/identity"), refetchInterval: 15_000 });
  const { events, connected } = useEvents();
  const pqOk = identity.data?.pqc?.registered && identity.data.pqc.matches;
  const groups: [string, NavItem[]][] = GROUPS.map(([g, xs]) => [g, xs.map((x) => ({ key: x.page, label: x.label, icon: x.icon, href: href(x.page) }))]);
  return (
    <Frame
      groups={groups}
      active={page}
      eyebrow="Casa"
      title={<>{TITLE[page]}{id ? <span className="text-ink/40"> / {id === "new" ? "New plan" : short(id, 4)}</span> : null}</>}
      mainKey={`${page}/${id ?? ""}`}
      sidebarCard={
        <a href={demoHref("overview")} className="mb-2 block rounded-xl bg-ink p-3.5 text-white transition hover:bg-black">
          <div className="flex items-center justify-between"><span className="text-[12px] font-medium">Judges' demo</span><Play className="h-4 w-4 text-gold" /></div>
          <div className="mt-1 text-[11px] leading-relaxed text-white/55">Real testnet runs, replayed step by step.</div>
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
        <div className="flex flex-wrap items-center gap-3 rounded-panel border border-seam/70 bg-shade/70 px-4 py-2.5 text-[12px]">
          <Pill tone="ok">Read-only preview</Pill>
          <span className="text-ink/60">{READ_ONLY_NOTE.replace(/^Read-only preview: t/, "T")}</span>
          <a href={demoHref("overview")} className="ml-auto font-medium text-ink underline decoration-ink/20 underline-offset-4 hover:decoration-ink">Open the judges' demo →</a>
        </div>
      ) : undefined}
    >
      {page === "overview" && <Overview identity={identity.data} events={events} />}
      {page === "exposure" && <Exposure identity={identity.data} />}
      {page === "plans" && <PlansPage id={id} />}
      {page === "live" && <Live events={events} planId={id ?? null} />}
      {page === "keepers" && <Keepers />}
      {page === "coalmine" && <Coalmine />}
      {page === "settings" && <Settings identity={identity.data} readOnly={readOnly} connected={connected} />}
    </Frame>
  );
}
