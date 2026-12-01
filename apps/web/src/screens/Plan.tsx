import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, short, type Keeper, type PlanSummary, type PlanView, type Rung } from "../api";
import { Button, Card, ChainLink, Chip, ConfirmDialog, DemoChip, ErrorLine, Field, inputCls } from "../components/ui";

const POLICY_COPY = {
  MONITOR: "Warn me only",
  REQUIRE_APPROVAL: "Ask me first",
  PRE_AUTHORIZED: "Act automatically (demo)",
} as const;
const POLICY_HELP = {
  MONITOR: "A broken Coalmine rung is recorded as an advisory. Nothing moves.",
  REQUIRE_APPROVAL: "A broken rung waits for your ML-DSA-87 approval before keepers release anything.",
  PRE_AUTHORIZED: "A broken rung triggers the evacuation after a 20-block grace period. For the demo.",
} as const;
const STATES = ["NONE", "ACTIVE", "PENDING_APPROVAL", "TRIGGERED", "RELEASED", "CANCELLED", "COMPROMISED"];
const STATE_TONE: Record<string, "accent" | "warn" | "danger" | "ok" | "muted"> = {
  ACTIVE: "accent", PENDING_APPROVAL: "warn", TRIGGERED: "danger", RELEASED: "ok", CANCELLED: "muted", COMPROMISED: "danger",
};

export function Plan({ planId, setPlanId }: { planId: string | null; setPlanId: (id: string | null) => void }) {
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<PlanSummary[]>("/api/plans") });
  return (
    <div className="space-y-4">
      <Card title="plans" right={<Button tone="muted" onClick={() => setPlanId(null)}>new plan</Button>}>
        {plans.data?.length ? (
          <ul className="flex flex-wrap gap-2 text-xs">
            {plans.data.map((p) => (
              <li key={p.planId}>
                <button type="button" onClick={() => setPlanId(p.planId)} className={`border px-2 py-1 ${p.planId === planId ? "border-accent text-accent" : "border-line text-muted hover:text-text"}`}>
                  {short(p.planId)} · {p.policy}{p.demo ? " · demo" : ""}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="font-sans text-sm text-muted">No plans yet.</p>}
      </Card>
      {planId ? <PlanDetail planId={planId} /> : <CreatePlanForm onCreated={setPlanId} />}
    </div>
  );
}

function CreatePlanForm({ onCreated }: { onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const keepers = useQuery({ queryKey: ["keepers"], queryFn: () => api<Keeper[]>("/api/keepers") });
  const coalmine = useQuery({ queryKey: ["coalmine"], queryFn: () => api<{ rungs: Rung[] }>("/api/coalmine") });
  const usable = useMemo(() => (keepers.data ?? []).filter((k) => k.active && k.cardValid && k.name), [keepers.data]);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const selected = chosen ?? usable.slice(0, 5).map((k) => k.name!);
  const [threshold, setThreshold] = useState(3);
  const [policy, setPolicy] = useState<keyof typeof POLICY_COPY>("MONITOR");
  const [triggers, setTriggers] = useState<string[]>(["PANIC"]);
  const [heartbeat, setHeartbeat] = useState(604800);
  const [rungId, setRungId] = useState("1");
  const [fee, setFee] = useState("1.5");
  const minFee = 0.5 * threshold;
  const create = useMutation({
    mutationFn: () => post<{ planId: string }>("/api/plans", {
      keepers: selected, threshold, policy, triggers, heartbeatSeconds: heartbeat, rungId, feeQor: fee, demoLabel: policy === "PRE_AUTHORIZED",
    }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["plans"] }); onCreated(r.planId); },
  });
  const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
  const valid = selected.length >= threshold && threshold >= 2 && triggers.length > 0 && Number(fee) >= minFee;

  return (
    <Card title="create a plan">
      <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <Field label={`keepers (${selected.length} selected)`} hint="Only active keepers whose card and ML-KEM key verify on chain.">
          <div className="grid gap-1">
            {(keepers.data ?? []).map((k) => {
              const ok = k.active && k.cardValid && !!k.name;
              return (
                <label key={k.address} className={`flex items-center gap-2 border border-line px-2 py-1 ${ok ? "" : "opacity-50"}`}>
                  <input type="checkbox" disabled={!ok} checked={!!k.name && selected.includes(k.name)} onChange={() => setChosen(toggle(selected, k.name!))} />
                  <span className="w-8">{k.name ?? "?"}</span>
                  <span className="text-muted">{short(k.address, 4)}</span>
                  <Chip tone={k.cardValid ? "ok" : "danger"}>card {k.cardValid ? "✓" : "✗"}</Chip>
                  <Chip tone={k.kemMatches ? "ok" : "danger"}>kem {k.kemMatches ? "✓" : "✗"}</Chip>
                  <span className="ml-auto text-muted">{k.slashed ? "slashed" : `${k.bond} QOR`}</span>
                </label>
              );
            })}
          </div>
        </Field>
        <div className="space-y-4">
          <Field label="threshold" hint={`${threshold} of ${selected.length} keepers must post their share to release the plan.`}>
            <div className="flex items-center gap-2">
              <Button tone="muted" onClick={() => setThreshold(Math.max(2, threshold - 1))}>−</Button>
              <span aria-live="polite">{threshold} of {selected.length}</span>
              <Button tone="muted" onClick={() => setThreshold(Math.min(selected.length, threshold + 1))}>+</Button>
            </div>
          </Field>
          <Field label="coalmine policy" hint={POLICY_HELP[policy]}>
            <select className={inputCls} value={policy} onChange={(e) => setPolicy(e.target.value as keyof typeof POLICY_COPY)}>
              {Object.entries(POLICY_COPY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="triggers">
            <div className="flex gap-3 text-sm">
              {["PANIC", "HEARTBEAT", "RUNG"].map((t) => (
                <label key={t} className="flex items-center gap-1"><input type="checkbox" checked={triggers.includes(t)} onChange={() => setTriggers(toggle(triggers, t))} />{t.toLowerCase()}</label>
              ))}
            </div>
          </Field>
          {triggers.includes("HEARTBEAT") && (
            <Field label="heartbeat">
              <select className={inputCls} value={heartbeat} onChange={(e) => setHeartbeat(Number(e.target.value))}>
                <option value={600}>10 minutes (demo)</option>
                <option value={86400}>1 day</option>
                <option value={604800}>7 days</option>
              </select>
            </Field>
          )}
          {triggers.includes("RUNG") && (
            <Field label="coalmine rung">
              <select className={inputCls} value={rungId} onChange={(e) => setRungId(e.target.value)}>
                {(coalmine.data?.rungs ?? []).map((r) => (
                  <option key={r.rungId} value={r.rungId} disabled={r.state === "BROKEN"}>rung {r.rungId} · {r.bits}-bit · {r.state}{r.backup ? " · backup" : ""}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="keeper fee pool (QOR)" hint={`At least ${minFee} QOR (0.5 per share). Unspent fees come back to you.`}>
            <input className={inputCls} value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" />
          </Field>
        </div>
        <div className="md:col-span-2">
          <Button type="submit" disabled={!valid || create.isPending}>{create.isPending ? "pre-signing, sealing, sending…" : "create plan"}</Button>
          <ErrorLine error={create.error} />
        </div>
      </form>
    </Card>
  );
}

type Act = "heartbeat" | "panic" | "approve" | "cancel" | "revoke";

function PlanDetail({ planId }: { planId: string }) {
  const qc = useQueryClient();
  const plan = useQuery({ queryKey: ["plan", planId], queryFn: () => api<PlanView>(`/api/plans/${planId}`), refetchInterval: 5000 });
  const [confirm, setConfirm] = useState<Act | null>(null);
  const message = useQuery({
    queryKey: ["message", planId, confirm],
    queryFn: () => api<{ messageHex: string; signatureBytes: number; warning?: string }>(`/api/plans/${planId}/message?action=${confirm}`),
    enabled: !!confirm && confirm !== "revoke",
  });
  const act = useMutation({
    mutationFn: (a: Act) => post<{ link?: string }>(`/api/plans/${planId}/${a}`, { confirm: true }),
    onSuccess: () => { setConfirm(null); qc.invalidateQueries({ queryKey: ["plan", planId] }); },
  });
  const p = plan.data;
  if (!p) return <Card title="plan"><p className="pulse text-sm text-muted">loading…</p><ErrorLine error={plan.error} /></Card>;
  const can = {
    heartbeat: p.triggers.includes("HEARTBEAT") && ["ACTIVE", "PENDING_APPROVAL"].includes(p.state),
    panic: ["ACTIVE", "PENDING_APPROVAL"].includes(p.state),
    approve: p.state === "PENDING_APPROVAL",
    cancel: ["ACTIVE", "PENDING_APPROVAL"].includes(p.state) || (p.state === "TRIGGERED" && p.sharesPosted < p.threshold),
    revoke: !["RELEASED"].includes(p.state),
  };
  const run = (a: Act) => (a === "heartbeat" || a === "approve" ? act.mutate(a) : setConfirm(a));

  return (
    <div className="space-y-4">
      <Card
        title={<span>plan <ChainLink value={p.planId} kind="tx" n={8} /></span>}
        right={<span className="flex gap-2"><Chip tone={STATE_TONE[p.state] ?? "muted"}>{p.state.replace("_", " ")}</Chip>{p.demo && <Chip tone="warn">demo policy</Chip>}</span>}
      >
        <ol className="flex flex-wrap gap-1 text-[11px]" aria-label="state machine">
          {STATES.map((s) => (
            <li key={s} aria-current={s === p.state ? "step" : undefined} className={`border px-2 py-1 ${s === p.state ? "border-accent bg-accent/10 text-accent" : "border-line text-muted"}`}>{s}</li>
          ))}
        </ol>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs md:grid-cols-4">
          <dt className="text-muted">policy</dt><dd>{POLICY_COPY[p.policy as keyof typeof POLICY_COPY] ?? p.policy}</dd>
          <dt className="text-muted">triggers</dt><dd>{p.triggers.join(", ").toLowerCase()}</dd>
          <dt className="text-muted">threshold</dt><dd>{p.threshold} of {p.n}</dd>
          <dt className="text-muted">fee pool</dt><dd>{p.feePool} QOR</dd>
          {p.triggers.includes("HEARTBEAT") && (<><dt className="text-muted">last heartbeat</dt><dd>{new Date(p.lastHeartbeat * 1000).toLocaleString()}</dd></>)}
          {p.state === "TRIGGERED" && (<><dt className="text-muted">release from block</dt><dd>{p.releaseNotBefore}</dd></>)}
        </dl>
      </Card>

      <Card title="keepers">
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {p.keepers.map((k) => (
            <div key={k.address} className={`border p-2 text-xs ${k.leaked ? "border-danger" : "border-line"}`}>
              <div className="flex justify-between"><span>{k.name ?? `#${k.idx}`}</span><ChainLink value={k.address} kind="address" n={3} /></div>
              <div className="mt-2 flex flex-wrap gap-1">
                <Chip tone={k.acked ? "ok" : "muted"}>ack {k.acked === null ? "?" : k.acked ? "✓" : "–"}</Chip>
                <Chip tone={k.posted ? "ok" : "muted"}>share {k.posted ? "posted" : "–"}</Chip>
                {k.leaked && <Chip tone="danger">slashed</Chip>}
              </div>
              <div className="mt-1 text-muted">bond {k.bond} QOR</div>
            </div>
          ))}
        </div>
      </Card>

      <Card title="outputs (fixed when the plan was sealed)">
        <table className="w-full text-xs">
          <thead className="text-muted"><tr><th className="text-left font-normal">#</th><th className="text-left font-normal">to harbor</th><th className="text-right font-normal">sats</th></tr></thead>
          <tbody>
            {p.outputs.map((o, i) => (
              <tr key={i} className="border-t border-line"><td>{i}</td><td><ChainLink value={o.address} kind="address" chain="btc" n={10} /></td><td className="text-right">{Number(o.value).toLocaleString()}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 break-all text-[11px] text-muted">outputsCommitment {p.outputsCommitment}</p>
        {p.execution.txid && <p className="mt-1 text-xs">executed: <ChainLink value={p.execution.txid} kind="tx" chain="btc" /> · {p.execution.confirmations} confirmation(s)</p>}
      </Card>

      <Card title="actions (signed with ML-DSA-87 in the local CLI process)">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => run("heartbeat")} disabled={!can.heartbeat || act.isPending}>heartbeat</Button>
          <Button tone="danger" onClick={() => run("panic")} disabled={!can.panic}>panic</Button>
          <Button tone="warn" onClick={() => run("approve")} disabled={!can.approve || act.isPending}>approve</Button>
          <Button tone="muted" onClick={() => run("cancel")} disabled={!can.cancel}>cancel</Button>
          <Button tone="muted" onClick={() => run("revoke")} disabled={!can.revoke}>revoke (bitcoin)</Button>
        </div>
        <ErrorLine error={!confirm && act.error} />
      </Card>

      {confirm && (
        <ConfirmDialog
          title={confirm === "revoke" ? "revoke: spend the source UTXOs" : `${confirm}: sign with ML-DSA-87`}
          confirmLabel={confirm === "revoke" ? "broadcast revocation" : `sign and send ${confirm}`}
          busy={act.isPending}
          onCancel={() => { setConfirm(null); act.reset(); }}
          onConfirm={() => act.mutate(confirm)}
          body={
            confirm === "revoke" ? (
              <p className="font-sans">Spends every source UTXO of this plan to a fresh address with SIGHASH_ALL. Once it confirms, the pre-signed evacuation can never be broadcast. This is the only real revocation.</p>
            ) : (
              <>
                {confirm === "cancel" && message.data?.warning && <p className="font-sans text-warn">{message.data.warning}</p>}
                {confirm === "panic" && <p className="font-sans">Triggers the plan at once, with no grace period. Keepers will release their shares.</p>}
                <p className="text-xs text-muted">exact message (CasaPlans.ownerMessageFor):</p>
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all bg-surface2 p-2 text-[11px]">{message.data?.messageHex ?? "…"}</pre>
                <p className="text-xs text-muted">signature: ML-DSA-87, {message.data?.signatureBytes ?? 4627} bytes</p>
              </>
            )
          }
        />
      )}
      {confirm && <ErrorLine error={act.error} />}
      {p.demo && <p className="text-xs text-muted"><DemoChip /> this plan uses the pre-authorised demo policy.</p>}
    </div>
  );
}
