import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { MEMPOOL, api, short, type FeedEvent, type PlanView } from "../api";
import { Card, ChainLink, Chip, DemoChip, StatusChip } from "../components/ui";

const SOURCE: Record<FeedEvent["source"], string> = { coalmine: "COAL", plans: "PLAN", keepers: "KEEP", btc: "BTC ", demo: "DEMO" };

function describe(e: FeedEvent): string {
  const d = e.data;
  switch (e.type) {
    case "RungActivated": return `rung ${d.rungId} activated: target derived on chain from a block hash`;
    case "RungBroken": return `rung ${d.rungId} solved by ${short(String(d.solver), 4)}`;
    case "PolicyAdvisory": return "policy: advisory only (MONITOR), nothing moves";
    case "ApprovalRequested": return "policy: owner approval requested";
    case "PlanCreated": return `plan created: ${d.threshold}-of-${(d.keepers ?? []).length}, ${d.policyName}`;
    case "PlanSealed": return `sealed: bundle ${d.bundleBytes} B, ${d.envelopes} ML-KEM envelopes`;
    case "PlanTriggered": return `TRIGGERED by ${d.kindName}${Number(d.releaseNotBefore) > Number(d.block) ? `, release from block ${d.releaseNotBefore}` : ""}`;
    case "SharePosted": return `keeper ${d.idx} posted its share`;
    case "PlanReleased": return "RELEASED: the threshold of shares is on chain";
    case "PlanCancelled": return "cancelled by the owner (ML-DSA-87)";
    case "LeakProven": return `leak proven: keeper ${d.idx} slashed`;
    case "Heartbeat": return "owner heartbeat";
    case "ExecutionReported": return `keeper reported the evacuation tx ${short(String(d.btcTxid), 6)}`;
    case "BtcBroadcast": return `signet tx broadcast ${short(String(d.txid), 6)}`;
    case "BtcConfirmed": return `confirmed in block ${d.blockHeight}`;
    case "AttackerCountdown": return `attacker holds the old key: sweep in ${d.secondsLeft} s`;
    case "AttackerSweep": return `sweep attempt: ${d.result}`;
    default: return e.type;
  }
}

interface MempoolTx { fee: number; vout: { scriptpubkey_address?: string; value: number }[]; status: { confirmed: boolean; block_height?: number } }

export function Live({ events, planId }: { events: FeedEvent[]; planId: string | null }) {
  const shown = useMemo(() => events.filter((e) => !planId || !e.planId || e.planId === planId), [events, planId]);
  const focus = planId ?? [...events].reverse().find((e) => e.planId)?.planId ?? null;
  const plan = useQuery({ queryKey: ["plan", focus], queryFn: () => api<PlanView>(`/api/plans/${focus}`), enabled: !!focus, refetchInterval: 5000 });
  const shares = events.filter((e) => e.type === "SharePosted" && e.planId === focus).length;
  const txid = (plan.data?.execution.txid ?? [...events].reverse().find((e) => e.type === "BtcBroadcast" && e.planId === focus)?.data.txid) as string | undefined;
  const tx = useQuery({ queryKey: ["btctx", txid], queryFn: () => fetch(`${MEMPOOL}/api/tx/${txid}`).then((r) => r.json()) as Promise<MempoolTx>, enabled: !!txid, refetchInterval: 20_000 });
  const tip = useQuery({ queryKey: ["tip"], queryFn: () => fetch(`${MEMPOOL}/api/blocks/tip/height`).then((r) => r.text()), enabled: !!tx.data?.status.confirmed, refetchInterval: 30_000 });
  const attacker = events.filter((e) => e.source === "demo");
  const lastAttack = attacker[attacker.length - 1];

  // Outputs unchanged: the first k outputs of the broadcast tx pay the harbor exactly the planned values.
  const planned = plan.data?.outputs ?? [];
  const unchanged = tx.data && planned.length > 0 && planned.every((o, i) => tx.data!.vout[i]?.scriptpubkey_address === o.address && String(tx.data!.vout[i]?.value) === o.value);
  const confirmations = tx.data?.status.confirmed && tip.data ? Number(tip.data) - (tx.data.status.block_height ?? 0) + 1 : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card title={`timeline${focus ? ` · plan ${short(focus)}` : ""}`}>
          {shown.length === 0 && <p className="font-sans text-sm text-muted">Waiting for events: rung activation, triggers, shares and the signet broadcast appear here as they happen.</p>}
          <ol className="space-y-1.5">
            {shown.map((e) => (
              <li key={e.id} className="grid grid-cols-[3.5rem_4.5rem_1fr_auto] items-start gap-2 border-b border-line/60 pb-1.5 text-xs">
                <span className="text-muted">{SOURCE[e.source]}</span>
                <span className="text-muted">{new Date(e.ts * 1000).toLocaleTimeString()}</span>
                <span className="flex flex-wrap items-center gap-1.5">
                  {describe(e)}
                  {e.type === "RungBroken" && <Chip tone="warn">classical benchmark · {String(e.data.bits ?? 40)}-bit</Chip>}
                  {e.demo && <DemoChip />}
                  {e.link && <a href={e.link} target="_blank" rel="noreferrer" className="text-accent underline decoration-line">link</a>}
                </span>
                <StatusChip status={e.status} />
              </li>
            ))}
          </ol>
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="shares">
          <div className="text-2xl" aria-live="polite">{Math.min(shares, plan.data?.threshold ?? 3)}/{plan.data?.threshold ?? 3}</div>
          <div className="mt-2 flex gap-1" aria-hidden>
            {Array.from({ length: plan.data?.threshold ?? 3 }, (_, i) => <span key={i} className={`h-2 flex-1 ${i < shares ? "bg-ok" : "bg-surface2"}`} />)}
          </div>
          <p className="mt-2 text-xs text-muted">{plan.data ? plan.data.state : "no plan selected"}</p>
        </Card>
        <Card title="signet transaction">
          {txid ? (
            <div className="space-y-1 text-xs">
              <ChainLink value={txid} kind="tx" chain="btc" />
              <div className="flex flex-wrap gap-1">
                {unchanged === undefined ? <Chip>checking outputs…</Chip> : unchanged ? <Chip tone="ok">outputs unchanged ✓</Chip> : <Chip tone="danger">outputs differ</Chip>}
                <Chip tone={confirmations ? "ok" : "muted"} pulse={!confirmations}>{confirmations ? `${confirmations} confirmation(s)` : "in mempool"}</Chip>
              </div>
              {tx.data && <div className="text-muted">keeper fee {tx.data.fee.toLocaleString()} sats (added by the keeper's own input)</div>}
              {unchanged && confirmations > 0 && <p className="pt-1 text-ok">Funds at harbor · outputs unchanged · {confirmations} confirmation(s)</p>}
            </div>
          ) : <p className="font-sans text-xs text-muted">No evacuation broadcast yet.</p>}
        </Card>
        <Card title={<span className="flex items-center gap-2">attacker <DemoChip /></span>}>
          {lastAttack ? (
            <div className="space-y-1 text-xs">
              {lastAttack.type === "AttackerCountdown" ? (
                <div className="text-2xl text-warn">{String(lastAttack.data.secondsLeft)} s</div>
              ) : (
                <div className={String(lastAttack.data.result).includes("empty") ? "text-ok" : "text-danger"}>sweep attempt: {String(lastAttack.data.result)}</div>
              )}
              <p className="text-muted">holds a copy of the exposed source key (demo script)</p>
            </div>
          ) : <p className="font-sans text-xs text-muted">Start <code className="font-mono">pnpm --filter @casa/tools attacker</code> to show the race.</p>}
        </Card>
      </div>
    </div>
  );
}
