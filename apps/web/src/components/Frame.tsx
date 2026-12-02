// The app frame shared by the Casa app and the judges' demo: a collapsible sidebar (hamburger on
// desktop, drawer on mobile), a slim sticky header, and an easing main area. No footer.
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { CasaLogo, CasaMark, Close, Exit, Menu } from "./icons";
import { modalOpen, useFocusTrap, useInert } from "./a11y";

export type NavItem = { key: string; label: string; icon: ComponentType<{ className?: string }>; href: string };

const isDesktop = () => matchMedia("(min-width: 1024px)").matches;
function useDesktop() {
  const [d, setD] = useState(isDesktop);
  useEffect(() => { const m = matchMedia("(min-width: 1024px)"); const on = () => setD(m.matches); m.addEventListener("change", on); return () => m.removeEventListener("change", on); }, []);
  return d;
}

export function Frame(p: {
  groups: [string, NavItem[]][];
  active: string;
  eyebrow: string;
  title: ReactNode;
  headerRight?: ReactNode;
  banner?: ReactNode;
  sidebarCard?: ReactNode;
  sidebarLinks?: { label: string; href: string; icon?: ComponentType<{ className?: string }>; collapsedOnly?: boolean }[];
  mainKey: string;
  storageKey?: string;
  children: ReactNode;
}) {
  const key = p.storageKey ?? "casa-sidebar";
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(key) === "collapsed");
  const [drawer, setDrawer] = useState(false);
  const desktop = useDesktop();
  const all = useMemo(() => p.groups.flatMap(([, xs]) => xs), [p.groups]);
  const aside = useRef<HTMLElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const mobileDrawer = drawer && !desktop;
  // Closed on mobile, the drawer is off-screen: keep it out of the tab order and the a11y tree.
  useInert(aside, !desktop && !drawer);
  useFocusTrap(aside, mobileDrawer, { onEscape: () => setDrawer(false), initial: closeBtn });
  useEffect(() => { localStorage.setItem(key, collapsed ? "collapsed" : "open"); }, [collapsed, key]);
  useEffect(() => { setDrawer(false); scrollTo(0, 0); }, [p.mainKey]);
  useEffect(() => { if (desktop) setDrawer(false); }, [desktop]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Shortcuts stay quiet while a dialog is open, in form fields and with modifier keys.
      if (modalOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest?.("input,textarea,select,[contenteditable]")) return;
      const i = Number(e.key);
      if (i >= 1 && i <= all.length) location.hash = all[i - 1].href.replace(/^#/, "");
      if (e.key === "[") setCollapsed((c) => !c);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [all]);
  const c = collapsed && desktop;
  const toggle = () => (desktop ? setCollapsed((x) => !x) : setDrawer((x) => !x));

  return (
    <div className="min-h-screen">
      {drawer && <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setDrawer(false)} aria-hidden />}
      <aside id="sidebar" aria-label="sidebar" ref={aside} tabIndex={-1}
        className={`fixed inset-y-0 left-0 z-50 w-[264px] border-r border-edge bg-card transition-[transform,width] duration-200 motion-reduce:transition-none lg:translate-x-0 ${collapsed ? "lg:w-[76px]" : "lg:w-[248px]"} ${drawer ? "translate-x-0" : "-translate-x-full"}`}>
        <button ref={closeBtn} type="button" onClick={() => setDrawer(false)} className="absolute right-3 top-5 rounded-full p-2 text-ink/60 hover:text-text lg:hidden" aria-label="close menu"><Close className="h-5 w-5" /></button>
        <div className="flex h-full flex-col">
          <a href="#/" className={`flex h-[68px] shrink-0 items-center ${c ? "justify-center" : "px-5"}`} aria-label="Casa home">
            {c ? <CasaMark className="h-7 w-auto text-text" /> : <CasaLogo />}
          </a>
          <nav aria-label="app" className="flex-1 space-y-6 overflow-y-auto px-3 pt-4">
            {p.groups.map(([g, items]) => (
              <div key={g}>
                {!c && <div className="mb-2 px-3 font-mono text-[11px] uppercase tracking-[0.12em] text-dim">{g}</div>}
                <ul className="space-y-1">
                  {items.map(({ key: k, label, icon: Icon, href }) => {
                    const on = k === p.active;
                    return (
                      <li key={k}>
                        <a href={href} onClick={() => setDrawer(false)} aria-current={on ? "page" : undefined} title={c ? label : undefined}
                          className={`group relative flex items-center gap-3 rounded-full py-2.5 text-[14px] font-medium transition ${c ? "justify-center px-0" : "px-3"} ${on ? "bg-ink text-white" : "text-ink/60 hover:bg-ink/[0.04] hover:text-text"}`}>
                          <Icon className={`h-[18px] w-[18px] shrink-0 ${on ? "text-gold" : ""}`} />
                          {!c && <span>{label}</span>}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <div className="space-y-1 p-3">
            {!c && p.sidebarCard}
            {(p.sidebarLinks ?? [{ label: "Back to site", href: "#/" }]).filter((l) => c || !l.collapsedOnly).map((l) => {
              const Icon = l.icon ?? Exit;
              return (
                <a key={l.href} href={l.href} title={c ? l.label : undefined} className={`flex items-center gap-3 rounded-xl py-2.5 text-[13px] text-ink/60 hover:text-text ${c ? "justify-center" : "px-3"}`}>
                  <Icon className="h-[18px] w-[18px]" />{!c && l.label}
                </a>
              );
            })}
          </div>
        </div>
      </aside>

      <div className={`transition-[padding] duration-200 motion-reduce:transition-none ${collapsed ? "lg:pl-[76px]" : "lg:pl-[248px]"}`}>
        <header className="sticky top-0 z-30 flex h-[68px] items-center justify-between gap-3 border-b border-edge bg-bg/80 px-4 backdrop-blur-md md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={toggle} aria-label="toggle menu" aria-controls="sidebar" aria-expanded={desktop ? !collapsed : drawer}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge bg-ink/[0.03] text-text transition hover:bg-ink/[0.07]">
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-dim">{p.eyebrow}</div>
              <div className="truncate text-[14px] font-medium text-text">{p.title}</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">{p.headerRight}</div>
        </header>
        {p.banner && <div className="mx-auto max-w-[1240px] px-4 pt-5 md:px-8">{p.banner}</div>}
        <main key={p.mainKey} className="page-in mx-auto max-w-[1240px] px-4 pb-24 pt-10 md:px-8">{p.children}</main>
      </div>
    </div>
  );
}
