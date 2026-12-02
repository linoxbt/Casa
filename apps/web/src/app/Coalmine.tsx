import { useQuery } from "@tanstack/react-query";
import { api, short, type Rung } from "../api";
import { Card, ChainLink, Display, ErrorLine, KV, Pill, Sub } from "../components/ui";
import { addressLink } from "../network";

const nice = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

export function Coalmine() {
  const q = useQuery({ queryKey: ["coalmine"], queryFn: () => api<{ registry: string; rungs: Rung[] }>("/api/coalmine"), refetchInterval: 30_000 });
  const rungs = q.data?.rungs ?? [];
  return (
    <div className="space-y-14">
      <section className="grid items-end gap-10 md:grid-cols-[1.2fr_1fr]">
        <div>
          <Display>A canary for the curve.<br /><span className="text-ink/45">Read live from the registry.</span></Display>
          <Sub className="max-w-lg">Each rung is an elliptic-curve discrete-log puzzle with a bounty. A solved rung is recorded on chain, and plans bound to it react by their policy.</Sub>
        </div>
        <KV items={[["Rungs", String(rungs.length || "—")], ["Registry", q.data?.registry ? <a href={addressLink(q.data.registry)} target="_blank" rel="noreferrer" className="text-text/90 underline decoration-ink/15 underline-offset-4 hover:decoration-brass">{short(q.data.registry, 4)}</a> : "—"]]} />
      </section>

      <div className="rounded-panel border border-warn/30 bg-warn/[0.05] px-4 py-3 text-[13px] text-ink/70">
        The 40-bit rung is a classical benchmark: a laptop solves it. It shows the trigger wiring, not a quantum result.
      </div>

      <section className="space-y-3">
        {q.isLoading && <Card><p className="breathe text-[13px] text-muted">Reading the registry…</p></Card>}
        {rungs.map((r) => (
          <div key={r.address} className="grid items-center gap-4 lift rounded-2xl border border-edge bg-card p-5 md:grid-cols-[1.2fr_1fr_1fr_auto]">
            <div className="flex items-center gap-4">
              <span className="font-mono text-[37px] font-light leading-none text-brass">{r.rungId}</span>
              <span><span className="block text-[15px] font-medium text-text">Rung {r.rungId}{r.backup ? " · backup" : ""}</span><ChainLink value={r.address} kind="address" n={4} /></span>
            </div>
            <div><div className="text-[11px] text-ink/60">Size</div><div className="font-mono text-[13px] text-text">{r.bits}-bit · {r.category.toLowerCase().replace(/_/g, " ")}</div></div>
            <div><div className="text-[11px] text-ink/60">Bounty</div><div className="font-mono text-[13px] text-text">{r.bounty}</div></div>
            <div className="flex flex-col items-start gap-1.5 md:items-end">
              <Pill tone={r.state === "BROKEN" ? "warn" : r.state === "ACTIVE" ? "ok" : "muted"}>{nice(r.state)}</Pill>
              {r.solver && <span className="font-mono text-[11px] text-ink/60">solver {short(r.solver, 3)}</span>}
            </div>
          </div>
        ))}
        <ErrorLine error={q.error} />
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        {[["Warn me", "Monitor", "The break is logged as an advisory. Nothing moves."], ["Ask me", "Require approval", "The plan waits for your ML-DSA-87 approval before keepers release."], ["Act", "Pre-authorized", "The plan triggers after a 20-block grace period."]].map(([t, k, d]) => (
          <Card key={t} title={t} right={<span className="font-mono text-[11px] text-ink/60">{k}</span>}><p className="text-[13px] leading-relaxed text-ink/60">{d}</p></Card>
        ))}
      </section>
    </div>
  );
}
