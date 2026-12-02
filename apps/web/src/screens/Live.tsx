import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { MEMPOOL, api, short, type FeedEvent, type PlanView } from "../api";
import { Card, ChainLink, DemoChip, Display, Panel, Pill, StatusChip } from "../components/ui";
import { HexIcon } from "../components/icons";

const SOURCE: Record<FeedEvent["source"], string> = { coalmine: "Coalmine", plans: "Plan", keepers: "Keeper", btc: "Bitcoin", demo: "Attacker" };

export function describe(e: FeedEvent): string {
  const d = e.data;
  switch (e.type) {
    case "RungActivated": return `Rung ${d.rungId} activated: target derived from a block hash`;
    case "RungBroken": return `Rung ${d.rungId} solved by ${short(String(d.solver), 4)}`;
    case "PolicyAdvisory": return "Advisory only: nothing moves";
    case "ApprovalRequested": return "Your approval is requested";
    case "PlanCreated": return `Plan sealed for ${(d.keepers ?? []).length} keepers, ${d.threshold} to release`;
    case "PlanSealed": return `${d.envelopes} ML-KEM envelopes, bundle ${d.bundleBytes} bytes`;
    case "PlanTriggered": return `Triggered by ${String(d.kindName ?? "").toLowerCase().replace("_", " ")}`;
    case "SharePosted": return `Keeper ${Number(d.idx) + 1} posted its share`;
    case "PlanReleased": return "Released: enough shares on chain";
    case "PlanCancelled": return "Cancelled with your ML-DSA-87 key";
    case "LeakProven": return `Leak proven: keeper ${Number(d.idx) + 1} slashed`;
    case "Heartbeat": return "Heartbeat";
    case "ExecutionReported": return `Keeper reported the evacuation`;
    case "BtcBroadcast": return "Evacuation broadcast on signet";
    case "BtcConfirmed": return `Confirmed in block ${d.blockHeight}`;
    case "AttackerCountdown": return `Holding the old key: sweep in ${d.secondsLeft} s`;
    case "AttackerSweep": return `Sweep attempt: ${d.result}`;
    default: return e.type;
  }
}

interface MempoolTx { fee: number; vout: { scriptpubkey_address?: string; value: number }[]; status: { confirmed: boolean; block_height?: number } }

export function Live({ events, planId }: { events: FeedEvent[]; planId: string | null }) {
  const shown = useMemo(() => events.filter((e) => !planId || !e.planId || e.planId === planId), [events, planId]);
  const focus = planId ?? [...events].reverse().find((e) => e.planId)?.planId ?? null;
  const plan = useQuery({ queryKey: ["plan", focus], queryFn: () => api<PlanView>(`/api/plans/${focus}`), enabled: !!focus, refetchInterval: 5000 });
  const threshold = plan.data?.threshold ?? 3;
  const shares = events.filter((e) => e.type === "SharePosted" && e.planId === focus).length;
  const txid = (plan.data?.execution.txid ?? [...events].reverse().find((e) => e.type === "BtcBroadcast" && e.planId === focus)?.data.txid) as string | undefined;
  const tx = useQuery({ queryKey: ["btctx", txid], queryFn: () => fetch(`${MEMPOOL}/api/tx/${txid}`).then((r) => r.json()) as Promise<MempoolTx>, enabled: !!txid, refetchInterval: 20_000 });
  const tip = useQuery({ queryKey: ["tip"], queryFn: () => fetch(`${MEMPOOL}/api/blocks/tip/height`).then((r) => r.text()), enabled: !!tx.data?.status.confirmed, refetchInterval: 30_000 });
  const attack = events.filter((e) => e.source === "demo").at(-1);

  // Outputs unchanged: the broadcast tx's first k outputs pay the harbor exactly the planned values.
  const planned = plan.data?.outputs ?? [];
  const unchanged = tx.data && planned.length > 0 && planned.every((o, i) => tx.data!.vout[i]?.scriptpubkey_address === o.address && String(tx.data!.vout[i]?.value) === o.value);
  const confirmations = tx.data?.status.confirmed && tip.data ? Number(tip.data) - (tx.data.status.block_height ?? 0) + 1 : 0;
  const received = planned.reduce((s, o) => s + Number(o.value), 0);

  return (
    <div className="space-y-14">
      <section>
        <Display>Watch the escape.<br /><span className="text-ink/45">Every step, as it happens.</span></Display>
        <p className="mt-5 max-w-lg text-[17px] text-muted">Every step of the evacuation as it happens: the canary, the trigger, three keeper shares, and the coins landing at your harbor.</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <div className="space-y-2.5">
          {shown.length === 0 && <Card><p className="text-[15px] text-muted">Waiting for events. Rung activation, triggers, shares and the signet broadcast appear here as they happen.</p></Card>}
          {shown.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-4 rounded-panel border border-edge bg-card px-4 py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] text-text">{describe(e)}</span>
                  {e.type === "RungBroken" && <Pill tone="warn">Classical benchmark · {String(e.data.bits ?? 40)}-bit</Pill>}
                  {e.demo && <DemoChip />}
                </div>
                <div className="mt-0.5 flex items-center gap-3 font-mono text-[12px] text-dim">
                  <span>{SOURCE[e.source]}</span>
                  <span>{new Date(e.ts * 1000).toLocaleTimeString()}</span>
                  {e.link && <a href={e.link} target="_blank" rel="noreferrer" className="underline decoration-ink/15 underline-offset-4 hover:text-text">view</a>}
                </div>
              </div>
              <StatusChip status={e.status} />
            </div>
          ))}
        </div>

        <div className="space-y-6">
          <Card title="Keeper shares" right={<span className="font-mono text-[13px] text-dim">{plan.data ? plan.data.state.toLowerCase().replace("_", " ") : "no plan"}</span>}>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${threshold}, minmax(0, 1fr))` }}>
              {Array.from({ length: threshold }, (_, i) => (
                <div key={i} className="rounded-panel border border-edge bg-tile px-3 py-3 font-mono">
                  <div className="text-[12px] text-dim">{String(i + 1).padStart(2, "0")}</div>
                  <div className={`mt-1 tracking-[0.25em] ${i < shares ? "text-brass" : "text-dim"}`} aria-hidden>••••••</div>
                </div>
              ))}
            </div>
            <p className="mt-3 font-mono text-[13px] text-muted" aria-live="polite">{Math.min(shares, threshold)} of {threshold} shares posted</p>
          </Card>

          <Card glow title="Harbor" right={txid ? (confirmations ? <Pill tone="ok">{confirmations} confirmation{confirmations === 1 ? "" : "s"}</Pill> : <Pill pulse>In mempool</Pill>) : <Pill>Waiting</Pill>}>
            <span className="inline-flex items-center gap-2 rounded-panel border border-edge bg-chip px-3 py-2 text-[15px]"><HexIcon />Bitcoin signet</span>
            <div className="mt-4 font-mono text-[36px] leading-none text-text">{txid ? received.toLocaleString() : "0"}<span className="ml-2 text-[15px] text-dim">sats</span></div>
            <Panel className="mt-4">
              <div className="text-[13px] text-muted">Evacuation transaction</div>
              <div className="mt-0.5">{txid ? <ChainLink value={txid} kind="tx" chain="btc" n={10} /> : <span className="font-mono text-[13px] text-dim">not broadcast yet</span>}</div>
            </Panel>
            {txid && (
              <ul className="mt-3 divide-y divide-ink/5 text-[14px]">
                <li className="flex justify-between py-2.5"><span className="text-text">Outputs</span>{unchanged === undefined ? <span className="text-muted">checking…</span> : unchanged ? <span className="text-brass">unchanged ✓</span> : <span className="text-danger">differ ✗</span>}</li>
                <li className="flex justify-between py-2.5"><span className="text-text">Keeper fee</span><span className="font-mono text-muted">{tx.data ? `${tx.data.fee.toLocaleString()} sats` : "…"}</span></li>
              </ul>
            )}
            <p className="mt-3 text-center text-[14px] text-muted">{unchanged && confirmations > 0 ? "Funds at harbor. Outputs unchanged." : "The destination was fixed when the plan was sealed."}</p>
          </Card>

          <Card title={<span className="flex items-center gap-2">Attacker <DemoChip /></span>}>
            {attack ? (
              attack.type === "AttackerCountdown"
                ? <div><div className="font-mono text-[40px] leading-none text-warn">{String(attack.data.secondsLeft)}s</div><p className="mt-2 text-[14px] text-muted">Holds a copy of the exposed key. Sweep attempt when the timer ends.</p></div>
                : <div><div className={`text-[20px] ${String(attack.data.result).includes("empty") ? "text-brass" : "text-danger"}`}>Sweep attempt: {String(attack.data.result)}</div><p className="mt-2 text-[14px] text-muted">By the time the attacker has the key, there is nothing left to take.</p></div>
            ) : <p className="text-[14px] text-muted">Start <span className="font-mono text-text">pnpm --filter @casa/tools attacker</span> to show the race.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
