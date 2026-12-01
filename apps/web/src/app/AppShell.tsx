// The inner app: a collapsible sidebar (hamburger) with every page, a slim top bar, no footer.
import { useEffect, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, getToken, setToken, short, type Identity } from "../api";
import { ReadOnlyContext, READ_ONLY_NOTE, fetchMode } from "../mode";
import { useEvents } from "../useEvents";
import { href, go, type Page } from "../router";
import { Button, Pill, inputCls } from "../components/ui";
import { CasaLogo, CasaMark, Canary, Close, Doc, Exit, Gear, Grid, Menu, People, Pulse, Scan } from "../components/icons";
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
const ALL = GROUPS.flatMap(([, xs]) => xs);
const TITLE: Record<Page, string> = Object.fromEntries(ALL.map((i) => [i.page, i.label])) as Record<Page, string>;

function TokenGate({ onSet }: { onSet: () => void }) {
  const [t, setT] = useState("");
  return (
    <main className="relative flex min-h-screen items-center justify-center px-6">
      <a href="#/" className="absolute left-6 top-6"><CasaLogo /></a>
      <div className="w-full max-w-[460px] rounded-[22px] border border-edge bg-card p-7 card-glow">
        <div>
          <CasaMark className="h-10 w-auto text-text" />
          <h1 className="mt-6 font-display text-[34px] font-light leading-[1.05] tracking-display text-text">Your keys stay<br />in your terminal.</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-white/60">This app only shows and asks. Every signature is made by <span className="font-mono text-text">casa serve</span> on this machine. Paste the token it printed once.</p>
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

const isDesktop = () => matchMedia("(min-width: 1024px)").matches;
function useDesktop() {
  const [d, setD] = useState(isDesktop);
  useEffect(() => { const m = matchMedia("(min-width: 1024px)"); const on = () => setD(m.matches); m.addEventListener("change", on); return () => m.removeEventListener("change", on); }, []);
  return d;
}

function Sidebar({ page, collapsed, onNavigate }: { page: Page; collapsed: boolean; onNavigate: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <a href="#/" className={`flex h-[68px] shrink-0 items-center ${collapsed ? "justify-center" : "px-5"}`} aria-label="Casa home">
        {collapsed ? <CasaMark className="h-7 w-auto text-text" /> : <CasaLogo />}
      </a>
      <nav aria-label="app" className="flex-1 space-y-6 overflow-y-auto px-3 pt-4">
        {GROUPS.map(([g, items]) => (
          <div key={g}>
            {!collapsed && <div className="mb-2 px-3 font-mono text-[11px] uppercase tracking-[0.12em] text-white/30">{g}</div>}
            <ul className="space-y-1">
              {items.map(({ page: p, label, icon: Icon }) => {
                const on = p === page;
                return (
                  <li key={p}>
                    <a href={href(p)} onClick={onNavigate} aria-current={on ? "page" : undefined} title={collapsed ? label : undefined}
                      className={`group relative flex items-center gap-3 rounded-xl py-2.5 text-[14px] font-medium transition ${collapsed ? "justify-center px-0" : "px-3"} ${on ? "bg-white/[0.06] text-text" : "text-white/55 hover:bg-white/[0.03] hover:text-text"}`}>
                      {on && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-lime" aria-hidden />}
                      <Icon className={`h-[18px] w-[18px] shrink-0 ${on ? "text-lime" : ""}`} />
                      {!collapsed && <span>{label}</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="space-y-3 p-3">
        {!collapsed && (
          <div className="rounded-xl border border-edge bg-white/[0.02] p-3.5">
            <div className="flex items-center justify-between"><span className="text-[13px] font-medium text-text">Testnet</span><span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden /></div>
            <div className="mt-1 font-mono text-[11px] leading-relaxed text-white/40">qorechain-diana · 9800<br />bitcoin signet</div>
          </div>
        )}
        <a href="#/" title={collapsed ? "Back to site" : undefined} className={`flex items-center gap-3 rounded-xl py-2.5 text-[14px] text-white/50 hover:text-text ${collapsed ? "justify-center" : "px-3"}`}>
          <Exit className="h-[18px] w-[18px]" />{!collapsed && "Back to site"}
        </a>
      </div>
    </div>
  );
}

function Shell({ page, id, readOnly }: { page: Page; id?: string; readOnly: boolean }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("casa-sidebar") === "collapsed");
  const [drawer, setDrawer] = useState(false);
  const desktop = useDesktop();
  useEffect(() => { localStorage.setItem("casa-sidebar", collapsed ? "collapsed" : "open"); }, [collapsed]);
  useEffect(() => { setDrawer(false); scrollTo(0, 0); }, [page, id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawer(false);
      if ((e.target as HTMLElement).closest("input,textarea,select") || e.metaKey || e.ctrlKey || e.altKey) return;
      const i = Number(e.key);
      if (i >= 1 && i <= ALL.length) go(ALL[i - 1].page);
      if (e.key === "[") setCollapsed((c) => !c);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const identity = useQuery({ queryKey: ["identity"], queryFn: () => api<Identity>("/api/identity"), refetchInterval: 15_000 });
  const { events, connected } = useEvents();
  const pqOk = identity.data?.pqc?.registered && identity.data.pqc.matches;
  const toggle = () => (desktop ? setCollapsed((c) => !c) : setDrawer((d) => !d));
  const w = collapsed ? "lg:w-[76px]" : "lg:w-[248px]";
  const pad = collapsed ? "lg:pl-[76px]" : "lg:pl-[248px]";

  return (
    <div className="min-h-screen">
      {drawer && <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setDrawer(false)} aria-hidden />}
      <aside id="sidebar" aria-label="sidebar"
        className={`fixed inset-y-0 left-0 z-50 w-[264px] border-r border-edge bg-[#0B0B0C] transition-[transform,width] duration-200 lg:translate-x-0 ${w} ${drawer ? "translate-x-0" : "-translate-x-full"}`}>
        <button type="button" onClick={() => setDrawer(false)} className="absolute right-3 top-5 rounded-full p-2 text-white/50 hover:text-text lg:hidden" aria-label="close menu"><Close className="h-5 w-5" /></button>
        <Sidebar page={page} collapsed={collapsed && desktop} onNavigate={() => setDrawer(false)} />
      </aside>

      <div className={`transition-[padding] duration-200 ${pad}`}>
        <header className="sticky top-0 z-30 flex h-[68px] items-center justify-between gap-3 border-b border-edge bg-bg/80 px-4 backdrop-blur-md md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={toggle} aria-label="toggle menu" aria-controls="sidebar" aria-expanded={desktop ? !collapsed : drawer}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge bg-white/[0.03] text-text transition hover:bg-white/[0.07]">
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-white/35">Casa</div>
              <div className="truncate text-[15px] font-medium text-text">{TITLE[page]}{id ? <span className="text-white/40"> / {id === "new" ? "New plan" : short(id, 4)}</span> : null}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex"><Pill tone="warn">Testnet</Pill></span>
            {identity.data && <span className="hidden md:inline-flex"><Pill tone={pqOk ? "lime" : "muted"}>ML-DSA-87 {pqOk ? "✓" : "unregistered"}</Pill></span>}
            {identity.data && (
              <span className="inline-flex items-center gap-2 rounded-full border border-moss bg-olive px-3.5 py-2 font-mono text-[12px] text-text md:text-[13px]" title={identity.data.evm}>
                {short(identity.data.evm, 4)}
                <span className={`inline-block h-1.5 w-1.5 rounded-full ${connected ? "bg-lime" : "bg-danger"}`} aria-label={connected ? "live feed connected" : "live feed offline"} />
              </span>
            )}
          </div>
        </header>

        {readOnly && (
          <div className="mx-auto max-w-[1120px] px-4 pt-5 md:px-8">
            <div className="flex flex-wrap items-center gap-3 rounded-panel border border-moss/70 bg-olive/70 px-4 py-2.5 text-[13px]">
              <Pill tone="lime">Read-only preview</Pill>
              <span className="text-white/60">{READ_ONLY_NOTE.replace(/^Read-only preview: t/, "T")}</span>
            </div>
          </div>
        )}

        <main className="mx-auto max-w-[1120px] px-4 pb-24 pt-10 md:px-8">
          {page === "overview" && <Overview identity={identity.data} events={events} />}
          {page === "exposure" && <Exposure identity={identity.data} />}
          {page === "plans" && <PlansPage id={id} />}
          {page === "live" && <Live events={events} planId={id ?? null} />}
          {page === "keepers" && <Keepers />}
          {page === "coalmine" && <Coalmine />}
          {page === "settings" && <Settings identity={identity.data} readOnly={readOnly} connected={connected} />}
        </main>
      </div>
    </div>
  );
}
