import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { MEMPOOL, api, short, type FeedEvent, type PlanView } from "../api";
import { Card, ChainLink, DemoChip, Display, Panel, Pill, StatusChip } from "../components/ui";
import { HexIcon } from "../components/icons";
import { useReadOnly } from "../mode";

const SOURCE: Record<FeedEvent["source"], string> = { coalmine: "Coalmine", plans: "Plan", keepers: "Keeper", btc: "Bitcoin", demo: "Attacker" };

/** One line per event. `keeperName` maps a keeper's index in the plan to its name (k6 sits at index 4). */
export function describe(e: FeedEvent, keeperName?: (idx: number) => string | null | undefined): string {
  const d = e.data;
  const kn = (i: unknown) => keeperName?.(Number(i)) ?? `Keeper ${Number(i) + 1}`;
  switch (e.type) {
    case "RungActivated": return `Rung ${d.rungId} activated: target derived from a block hash`;
    case "RungBroken": return `Rung ${d.rungId} solved by ${short(String(d.solver), 4)}`;
    case "PolicyAdvisory": return "Advisory only: nothing moves";
    case "ApprovalRequested": return "Your approval is requested";
    case "PlanCreated": return `Plan sealed for ${(d.keepers ?? []).length} keepers, ${d.threshold} to release`;
    case "PlanSealed": return `${d.envelopes} ML-KEM envelopes, bundle ${d.bundleBytes} bytes`;
    case "PlanTriggered": return `Triggered by ${String(d.kindName ?? "").toLowerCase().replace("_", " ")}`;
    case "SharePosted": return `${kn(d.idx)} posted its share`;
    case "PlanReleased": return "Released: enough shares on chain";
    case "PlanCancelled": return "Cancelled with your ML-DSA-87 key";
    case "LeakProven": return `Leak proven: ${kn(d.idx)} slashed`;
    case "Heartbeat": return "Heartbeat";
    case "ExecutionReported": return `Keeper reported the evacuation`;
    case "BtcBroadcast": return "Evacuation broadcast on signet";
    case "BtcConfirmed": return `Confirmed in block ${d.blockHeight}`;
    case "AttackerCountdown": return `Holding the old key: sweep in ${d.secondsLeft} s`;
    case "AttackerSweep": return `Sweep attempt: ${d.result}`;
    default: return e.type;
  }
}

const getJson = <T,>(url: string) => fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(`HTTP ${r.status}`))));

interface MempoolTx { fee: number; vout: { scriptpubkey_address?: string; value: number }[]; status: { confirmed: boolean; block_height?: number } }

export function Live({ events, planId }: { events: FeedEvent[]; planId: string | null }) {
  const shown = useMemo(() => events.filter((e) => !planId || !e.planId || e.planId === planId), [events, planId]);
  const focus = planId ?? [...events].reverse().find((e) => e.planId)?.planId ?? null;
  const plan = useQuery({ queryKey: ["plan", focus], queryFn: () => api<PlanView>(`/api/plans/${focus}`), enabled: !!focus, refetchInterval: 5000 });
  const threshold = plan.data?.threshold ?? 3;
  const shares = Math.max(events.filter((e) => e.type === "SharePosted" && e.planId === focus).length, plan.data?.sharesPosted ?? 0);
  const txid = (plan.data?.execution.txid ?? [...events].reverse().find((e) => e.type === "BtcBroadcast" && e.planId === focus)?.data.txid) as string | undefined;
  const tx = useQuery({ queryKey: ["btctx", txid], queryFn: () => getJson<MempoolTx>(`${MEMPOOL}/api/tx/${txid}`), enabled: !!txid, refetchInterval: 20_000 });
  const tip = useQuery({ queryKey: ["tip"], queryFn: () => fetch(`${MEMPOOL}/api/blocks/tip/height`).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`)))), enabled: !!tx.data?.status.confirmed, refetchInterval: 30_000 });
  const attack = events.filter((e) => e.source === "demo").at(-1);
  const readOnly = useReadOnly();
  const keeperName = (i: number) => plan.data?.keepers.find((k) => k.idx === i)?.name;
  // A broadcast stays "pending" in the feed; once its tx confirms (here or via a BtcConfirmed event), show it as done.
  const confirmedTx = new Set(events.filter((e) => e.type === "BtcConfirmed").map((e) => String(e.data.txid ?? "")));

  // Outputs check, three states: "same" when the broadcast tx's first k outputs pay exactly the
  // planned values, "differ" only when both sides are known and disagree, otherwise unknown
  // (plan or tx still loading, or the plan's outputs are not public).
  const planned = plan.data?.outputs ?? [];
  const outputs: "checking" | "unknown" | "same" | "differ" =
    !tx.data || !plan.data ? (tx.isError || plan.isError ? "unknown" : "checking")
    : planned.length === 0 || plan.data?.outputsSource === "btc-tx" ? "unknown"
    : planned.every((o, i) => tx.data!.vout[i]?.scriptpubkey_address === o.address && String(tx.data!.vout[i]?.value) === String(o.value)) ? "same" : "differ";
  const confirmations = tx.data?.status.confirmed && tip.data ? Number(tip.data) - (tx.data.status.block_height ?? 0) + 1 : 0;
  // Sats at the harbor: read from the broadcast tx (outputs to the planned addresses, or to the plan's
  // harbor when the planned outputs are not public); the planned sum only until the tx is read.
  const harborAddrs = new Set(planned.length ? planned.map((o) => o.address) : plan.data?.harbor ? [plan.data.harbor] : []);
  const received: number | null = tx.data && harborAddrs.size
    ? tx.data.vout.filter((v) => v.scriptpubkey_address && harborAddrs.has(v.scriptpubkey_address)).reduce((s, v) => s + v.value, 0)
    : planned.length ? planned.reduce((s, o) => s + Number(o.value), 0) : null;

  return (
    <div className="space-y-14">
      <section>
        <Display>Watch the escape.<br /><span className="text-ink/45">Every step, as it happens.</span></Display>
        <p className="mt-5 max-w-lg text-[16px] text-muted">Every step of the evacuation as it happens: the canary, the trigger, three keeper shares, and the coins landing at your harbor.</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <div className="space-y-2.5">
          {shown.length === 0 && <Card><p className="text-[14px] text-muted">Waiting for events. Rung activation, triggers, shares and the signet broadcast appear here as they happen.</p></Card>}
          {shown.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-4 rounded-panel border border-edge bg-card px-4 py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] text-text">{describe(e, (i) => (e.planId === focus ? keeperName(i) : undefined))}</span>
                  {e.type === "RungBroken" && <Pill tone="warn">Classical benchmark · {String(e.data.bits ?? 40)}-bit</Pill>}
                  {e.demo && <DemoChip />}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 font-mono text-[11px] text-dim">
                  <span>{SOURCE[e.source]}</span>
                  <span>{new Date(e.ts * 1000).toLocaleTimeString()}</span>
                  {e.link && <a href={e.link} target="_blank" rel="noreferrer" className="underline decoration-ink/15 underline-offset-4 hover:text-text">view</a>}
                </div>
              </div>
              <StatusChip status={e.type === "BtcBroadcast" && e.status === "pending" && (confirmedTx.has(String(e.data.txid)) || (String(e.data.txid) === txid && confirmations > 0)) ? "verified" : e.status} />
            </div>
          ))}
        </div>

        <div className="space-y-6">
          <Card title="Keeper shares" right={<span className="font-mono text-[12px] text-dim">{plan.data ? plan.data.state.toLowerCase().replace("_", " ") : "no plan"}</span>}>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${threshold}, minmax(0, 1fr))` }}>
              {Array.from({ length: threshold }, (_, i) => (
                <div key={i} className="min-w-0 overflow-hidden rounded-panel border border-edge bg-tile px-3 py-3 font-mono">
                  <div className="text-[11px] text-dim">{String(i + 1).padStart(2, "0")}</div>
                  <div className={`mt-1 truncate tracking-[0.15em] sm:tracking-[0.25em] ${i < shares ? "text-brass" : "text-dim"}`} aria-hidden>••••••</div>
                </div>
              ))}
            </div>
            <p className="mt-3 font-mono text-[12px] text-muted" aria-live="polite">{Math.min(shares, threshold)} of {threshold} shares posted</p>
          </Card>

          <Card glow title="Harbor" right={txid ? (confirmations ? <Pill tone="ok">{confirmations} confirmation{confirmations === 1 ? "" : "s"}</Pill> : <Pill pulse>In mempool</Pill>) : <Pill>Waiting</Pill>}>
            <span className="inline-flex items-center gap-2 rounded-panel border border-edge bg-chip px-3 py-2 text-[14px]"><HexIcon />Bitcoin signet</span>
            <div className="mt-4 font-mono text-[33px] leading-none text-text" aria-live="polite">{!txid ? "0" : received !== null ? received.toLocaleString() : tx.isLoading || plan.isLoading ? <span className="breathe text-dim">…</span> : "—"}<span className="ml-2 text-[14px] text-dim">sats</span></div>
            <Panel className="mt-4">
              <div className="text-[12px] text-muted">Evacuation transaction</div>
              <div className="mt-0.5">{txid ? <ChainLink value={txid} kind="tx" chain="btc" n={10} /> : <span className="font-mono text-[12px] text-dim">not broadcast yet</span>}</div>
            </Panel>
            {txid && (
              <ul className="mt-3 divide-y divide-ink/5 text-[13px]">
                <li className="flex justify-between gap-3 py-2.5"><span className="text-text">Outputs</span>{outputs === "checking" ? <span className="text-muted">checking…</span> : outputs === "same" ? <span className="text-brass">unchanged ✓</span> : outputs === "differ" ? <span className="text-danger">differ from the plan ✗</span> : <span className="text-muted" title="The planned outputs are not public for this plan, or the transaction could not be read.">—</span>}</li>
                <li className="flex justify-between gap-3 py-2.5"><span className="text-text">Network fee (paid by keeper)</span><span className="font-mono text-muted">{tx.data ? `${tx.data.fee.toLocaleString()} sats` : tx.isError ? "—" : "…"}</span></li>
              </ul>
            )}
            <p className="mt-3 text-center text-[13px] text-muted">{confirmations > 0 && outputs === "same" ? "Funds at harbor. Outputs unchanged." : confirmations > 0 && received ? "Confirmed at the harbor." : "The destination was fixed when the plan was sealed."}</p>
          </Card>

          <Card title={<span className="flex items-center gap-2">Attacker <DemoChip /></span>}>
            {attack ? (
              attack.type === "AttackerCountdown"
                ? <div><div className="font-mono text-[37px] leading-none text-warn">{String(attack.data.secondsLeft)}s</div><p className="mt-2 text-[13px] text-muted">Holds a copy of the exposed key. Sweep attempt when the timer ends.</p></div>
                : <div><div className={`text-[19px] ${String(attack.data.result).includes("empty") ? "text-brass" : "text-danger"}`}>Sweep attempt: {String(attack.data.result)}</div><p className="mt-2 text-[13px] text-muted">By the time the attacker has the key, there is nothing left to take.</p></div>
            ) : readOnly
              ? <p className="text-[13px] text-muted">The attacker race is a local demo tool: it runs beside <span className="font-mono text-text">casa serve</span> during a recording, never on this preview.</p>
              : <p className="text-[13px] text-muted">Start <span className="font-mono text-text">pnpm --filter @casa/tools attacker</span> to show the race.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
