import { useQuery } from "@tanstack/react-query";
import { api, short, type Exposure, type FeedEvent, type Identity, type Keeper, type PlanSummary, type PlanView, type Rung } from "../api";
import { Card, Display, Panel, Pill, StatusChip, Sub, Copy, ChainLink } from "../components/ui";
import { Arrow } from "../components/icons";
import { href, type Page } from "../router";
import { describe } from "../screens/Live";

const nice = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

function Stat({ label, value, sub, page, tone }: { label: string; value: React.ReactNode; sub: React.ReactNode; page: Page; tone?: "lime" | "danger" | "warn" }) {
  const c = tone === "lime" ? "text-lime" : tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-text";
  return (
    <a href={href(page)} className="group flex flex-col justify-between rounded-[18px] border border-edge bg-card p-5 transition hover:border-white/20">
      <div className="flex items-center justify-between text-[13px] text-white/50">{label}<Arrow className="h-3.5 w-3.5 opacity-0 transition group-hover:opacity-100" /></div>
      <div className={`mt-6 font-display text-[26px] font-light tracking-h2 ${c}`}>{value}</div>
      <div className="mt-1 font-mono text-[12px] text-white/40">{sub}</div>
    </a>
  );
}

export function Overview({ identity, events }: { identity?: Identity; events: FeedEvent[] }) {
  const src = identity?.signetSource;
  const exp = useQuery({ queryKey: ["exposure", src], queryFn: () => api<Exposure>(`/api/exposure?address=${src}`), enabled: !!src });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<PlanSummary[]>("/api/plans") });
  const latestId = plans.data?.[0]?.planId;
  const latest = useQuery({ queryKey: ["plan", latestId], queryFn: () => api<PlanView>(`/api/plans/${latestId}`), enabled: !!latestId, refetchInterval: 10_000 });
  const keepers = useQuery({ queryKey: ["keepers"], queryFn: () => api<Keeper[]>("/api/keepers") });
  const coal = useQuery({ queryKey: ["coalmine"], queryFn: () => api<{ rungs: Rung[] }>("/api/coalmine") });
  const active = (keepers.data ?? []).filter((k) => k.active && !k.slashed).length;
  const rung = coal.data?.rungs.find((r) => !r.backup);
  const recent = [...events].reverse().slice(0, 6);
  const exposed = exp.data?.status === "exposed";
  const pqOk = identity?.pqc?.registered && identity.pqc.matches;

  return (
    <div className="space-y-14">
      <section>
        <Display>Your escape,<br />at a glance.</Display>
        <Sub className="max-w-lg">What is exposed, what is sealed, and who is standing by. Every number here comes from the chain.</Sub>
      </section>

      <section>
        <div className="font-mono text-[13px] text-white/50">{src ? `${src.slice(0, 8)} ${src.slice(8, 12)} .. ${src.slice(-8, -4)} ${src.slice(-4)}` : "no signet source configured"}</div>
        <div className="mt-2 font-mono text-[64px] font-light leading-none tracking-[-0.04em] text-neon md:text-[96px]" aria-live="polite">
          {exp.data ? Number(exp.data.totalSats).toLocaleString() : exp.isFetching ? <span className="breathe text-white/20">……</span> : "0"}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[14px] text-white/50">
          <span>sats at your signet source</span>
          {exp.data && (exposed ? <Pill tone="danger">Key exposed</Pill> : <Pill>Hidden until spent</Pill>)}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat page="exposure" label="Source" value={exp.data ? (exposed ? "Exposed" : "Hidden") : "—"} sub={exp.data ? `${exp.data.utxos.length} unspent output${exp.data.utxos.length === 1 ? "" : "s"}` : "scan to check"} tone={exposed ? "danger" : undefined} />
        <Stat page="plans" label="Latest plan" value={latest.data ? nice(latest.data.state) : plans.data?.length === 0 ? "None" : "—"} sub={`${plans.data?.length ?? 0} plan${plans.data?.length === 1 ? "" : "s"} on chain`} tone={latest.data?.state === "ACTIVE" || latest.data?.state === "RELEASED" ? "lime" : latest.data?.state === "TRIGGERED" ? "warn" : undefined} />
        <Stat page="keepers" label="Keepers" value={keepers.data ? `${active} of ${keepers.data.length}` : "—"} sub="bonded and active" tone={active >= 3 ? "lime" : undefined} />
        <Stat page="coalmine" label="Coalmine" value={rung ? nice(rung.state) : "—"} sub={rung ? `rung ${rung.rungId} · ${rung.bits}-bit` : "loading"} tone={rung?.state === "BROKEN" ? "warn" : undefined} />
      </section>

      <section className="grid gap-6 lg:grid-cols-[1fr_1.25fr]">
        <Card title="This machine" right={<Pill tone={pqOk ? "lime" : "muted"}>{pqOk ? "ML-DSA-87 registered" : identity?.pqc?.registered ? "Key mismatch" : "Not registered"}</Pill>}>
          {identity ? (
            <ul className="divide-y divide-white/5 text-[14px]">
              <li className="flex items-center justify-between gap-3 py-3"><span className="text-white/60">Owner</span><span className="flex items-center gap-2"><ChainLink value={identity.evm} kind="address" n={4} /><Copy value={identity.evm} /></span></li>
              <li className="flex items-center justify-between gap-3 py-3"><span className="text-white/60">Balance</span><span className="font-mono text-[13px] text-text">{identity.balance}</span></li>
              <li className="flex items-center justify-between gap-3 py-3"><span className="text-white/60">EVM window</span><span className="font-mono text-[13px] text-text">{identity.window?.live ? `${Number(identity.window.remainingBlocks).toLocaleString()} blocks` : "closed"}</span></li>
              <li className="flex items-center justify-between gap-3 py-3"><span className="text-white/60">Harbor</span>{identity.signetHarbor ? <ChainLink value={identity.signetHarbor} kind="address" chain="btc" n={6} /> : <span className="text-white/40">not set</span>}</li>
            </ul>
          ) : <p className="breathe text-[14px] text-muted">Loading identity…</p>}
          <a href={href("settings")} className="mt-3 inline-flex items-center gap-2 text-[13px] text-white/50 hover:text-text">All details <Arrow /></a>
        </Card>

        <Card title="Recent activity" right={<a href={href("live")} className="inline-flex items-center gap-1.5 text-[13px] text-white/50 hover:text-text">Live <Arrow /></a>}>
          {recent.length === 0 ? <Panel className="text-[14px] text-muted">Quiet. Triggers, shares and broadcasts appear here as they happen.</Panel> : (
            <ul className="space-y-2">
              {recent.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 rounded-panel border border-edge bg-panel/60 px-4 py-3">
                  <span className="min-w-0"><span className="block truncate text-[14px] text-text">{describe(e)}</span><span className="font-mono text-[12px] text-white/40">{new Date(e.ts * 1000).toLocaleTimeString()}{e.planId ? ` · ${short(e.planId, 3)}` : ""}</span></span>
                  <StatusChip status={e.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>

      <section className="grid gap-3 md:grid-cols-3">
        {([["exposure", "Scan an address", "See whether a public key is already on-chain."], ["plans", "Seal a plan", "Pre-sign, split, seal to five keepers."], ["live", "Watch the escape", "Shares, broadcast, confirmations."]] as [Page, string, string][]).map(([p, t, d]) => (
          <a key={p} href={p === "plans" ? href("plans", "new") : href(p)} className="group rounded-[18px] border border-edge px-5 py-4 transition hover:border-moss hover:bg-olive/50">
            <div className="flex items-center justify-between text-[15px] font-medium text-text">{t}<Arrow className="h-4 w-4 text-white/40 transition group-hover:text-lime" /></div>
            <p className="mt-1 text-[13px] text-white/50">{d}</p>
          </a>
        ))}
      </section>
    </div>
  );
}
