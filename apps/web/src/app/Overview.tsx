import { useQuery } from "@tanstack/react-query";
import { api, short, type Exposure, type FeedEvent, type Identity, type Keeper, type PlanSummary, type PlanView, type Rung } from "../api";
import { Card, Display, Panel, Pill, StatusChip, Sub, Copy, ChainLink } from "../components/ui";
import { Arrow } from "../components/icons";
import { Guilloche, PillLink } from "../components/ornament";
import { href, type Page } from "../router";
import { describe } from "../screens/Live";

const nice = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

function Stat({ label, value, sub, page, tone }: { label: string; value: React.ReactNode; sub: React.ReactNode; page: Page; tone?: "ok" | "danger" | "warn" | "muted" }) {
  const c = tone === "ok" ? "text-brass" : tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : tone === "muted" ? "text-muted" : "text-text";
  return (
    <a href={href(page)} className="lift group flex min-w-0 flex-col justify-between rounded-2xl border border-edge bg-card p-4 hover:border-ink/20 md:p-5">
      <div className="flex items-center justify-between text-[12px] text-ink/60">{label}<Arrow className="h-3.5 w-3.5 opacity-0 transition group-hover:opacity-100" /></div>
      <div className={`mt-4 break-words font-display text-[20px] font-medium leading-tight tracking-h2 md:mt-6 md:text-[24px] ${c}`}>{value}</div>
      <div className="mt-1 truncate font-mono text-[11px] text-ink/60">{sub}</div>
    </a>
  );
}

export function Overview({ identity, events }: { identity?: Identity; events: FeedEvent[] }) {
  const src = identity?.signetSource;
  const exp = useQuery({ queryKey: ["exposure", src], queryFn: () => api<Exposure>(`/api/exposure?address=${encodeURIComponent(src ?? "")}`), enabled: !!src });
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
  const empty = exposed && exp.data?.utxos.length === 0;
  const st = latest.data?.state;
  const planTone = st === "ACTIVE" || st === "RELEASED" ? "ok" : st === "COMPROMISED" ? "danger" : st === "TRIGGERED" || st === "PENDING_APPROVAL" ? "warn" : st === "CANCELLED" ? "muted" : undefined;

  return (
    <div className="space-y-14">
      <section className="grid items-center gap-10 lg:grid-cols-[1.15fr_1fr]">
        <div>
          <Display>Your escape, at a glance.<br /><span className="text-ink/45">Straight from the chain.</span></Display>
          <Sub className="max-w-lg">What is exposed, what is sealed, and who is standing by.</Sub>
          <div className="mt-8 flex flex-wrap gap-3">
            <PillLink href={href("plans", "new")}>Seal a plan</PillLink>
            <PillLink tone="light" href={href("exposure")}>Scan an address</PillLink>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[420px]">
          <Guilloche size={420} className="!h-auto !w-full aspect-square">
            <div className="font-mono text-[11px] text-ink/60">{src ? `${src.slice(0, 8)} .. ${src.slice(-6)}` : "no signet source"}</div>
            <div className="mt-2 font-display text-[52px] font-medium leading-none tracking-[-0.04em] text-ink md:text-[59px]" aria-live="polite">
              {exp.data ? Number(exp.data.totalSats).toLocaleString() : exp.isFetching ? <span className="breathe text-ink/45" aria-label="loading">…</span> : "0"}
            </div>
            <div className="mt-2 text-[14px] text-ink/60">sats at your signet source</div>
            {exp.data && <div className="mt-3">{empty ? <Pill>Key exposed · nothing left</Pill> : exposed ? <Pill tone="danger">Key exposed</Pill> : <Pill>Hidden until spent</Pill>}</div>}
          </Guilloche>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat page="exposure" label="Source" value={exp.data ? (empty ? "Exposed · empty" : exposed ? "Exposed" : "Hidden") : "—"} sub={exp.data ? `${exp.data.utxos.length} unspent output${exp.data.utxos.length === 1 ? "" : "s"}` : "scan to check"} tone={empty ? "muted" : exposed ? "danger" : undefined} />
        <Stat page="plans" label="Latest plan" value={latest.data ? nice(latest.data.state) : plans.data?.length === 0 ? "None" : "—"} sub={`${plans.data?.length ?? 0} plan${plans.data?.length === 1 ? "" : "s"} on chain`} tone={planTone} />
        <Stat page="keepers" label="Keepers" value={keepers.data ? `${active} of ${keepers.data.length}` : "—"} sub="bonded and active" tone={active >= 3 ? "ok" : undefined} />
        <Stat page="coalmine" label="Coalmine" value={rung ? nice(rung.state) : "—"} sub={rung ? `rung ${rung.rungId} · ${rung.bits}-bit` : "loading"} tone={rung?.state === "BROKEN" ? "warn" : undefined} />
      </section>

      <section className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <Card className="min-w-0" title="This machine" right={<Pill tone={pqOk ? "ok" : "muted"}>{pqOk ? "ML-DSA-87 registered" : identity?.pqc?.registered ? "Key mismatch" : "Not registered"}</Pill>}>
          {identity ? (
            <ul className="divide-y divide-ink/5 text-[13px]">
              <li className="flex items-center justify-between gap-3 py-3"><span className="text-ink/60">Owner</span><span className="flex items-center gap-2"><ChainLink value={identity.evm} kind="address" n={4} /><Copy value={identity.evm} /></span></li>
              <li className="flex items-center justify-between gap-3 py-3"><span className="text-ink/60">Balance</span><span className="font-mono text-[12px] text-text">{identity.balance}</span></li>
              <li className="flex items-center justify-between gap-3 py-3"><span className="text-ink/60">EVM window</span><span className="font-mono text-[12px] text-text">{identity.window?.live ? `${Number(identity.window.remainingBlocks).toLocaleString()} blocks` : "closed"}</span></li>
              <li className="flex items-center justify-between gap-3 py-3"><span className="text-ink/60">Harbor</span>{identity.signetHarbor ? <ChainLink value={identity.signetHarbor} kind="address" chain="btc" n={6} /> : <span className="text-ink/60">{identity.harborHidden ? "hidden until release" : "not set"}</span>}</li>
            </ul>
          ) : <p className="breathe text-[13px] text-muted">Loading identity…</p>}
          <a href={href("settings")} className="mt-3 inline-flex items-center gap-2 text-[12px] text-ink/60 hover:text-text">All details <Arrow /></a>
        </Card>

        <Card className="min-w-0" title="Recent activity" right={<a href={href("live")} className="inline-flex items-center gap-1.5 text-[12px] text-ink/60 hover:text-text">Live <Arrow /></a>}>
          {recent.length === 0 ? <Panel className="text-[13px] text-muted">Quiet. Triggers, shares and broadcasts appear here as they happen.</Panel> : (
            <ul className="space-y-2">
              {recent.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 rounded-panel border border-edge bg-panel/60 px-4 py-3">
                  <span className="min-w-0"><span className="block truncate text-[13px] text-text">{describe(e)}</span><span className="font-mono text-[11px] text-ink/60">{new Date(e.ts * 1000).toLocaleTimeString()}{e.planId ? ` · ${short(e.planId, 3)}` : ""}</span></span>
                  <StatusChip status={e.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>

      <section className="grid gap-3 md:grid-cols-3">
        {([["exposure", "Scan an address", "See whether a public key is already on-chain."], ["plans", "Seal a plan", "Pre-sign, split, seal to five keepers."], ["live", "Watch the escape", "Shares, broadcast, confirmations."]] as [Page, string, string][]).map(([p, t, d]) => (
          <a key={p} href={p === "plans" ? href("plans", "new") : href(p)} className="lift group rounded-2xl border border-edge bg-card px-5 py-4 hover:border-seam hover:bg-shade/50">
            <div className="flex items-center justify-between text-[14px] font-medium text-text">{t}<Arrow className="h-4 w-4 text-ink/60 transition group-hover:text-brass" /></div>
            <p className="mt-1 text-[12px] text-ink/60">{d}</p>
          </a>
        ))}
      </section>
    </div>
  );
}
