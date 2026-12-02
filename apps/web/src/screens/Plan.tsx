import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, MEMPOOL, api, post, short, type ActionResult, type Keeper, type PlanSummary, type Identity, type PlanView, type RevokeResult, type Rung } from "../api";
import { Button, Card, ChainLink, ConfirmDialog, Copy, DemoChip, Display, ErrorLine, Field, Panel, Pill, Steps, Sub, inputCls, type Tone } from "../components/ui";
import { go, href } from "../router";
import { READ_ONLY_NOTE, useReadOnly } from "../mode";

const POLICY = {
  MONITOR: { label: "Warn me only", help: "A broken Coalmine rung is recorded as an advisory. Nothing moves." },
  REQUIRE_APPROVAL: { label: "Ask me first", help: "A broken rung waits for your ML-DSA-87 approval before any keeper releases a share." },
  PRE_AUTHORIZED: { label: "Act automatically", help: "A broken rung triggers the evacuation after a 20-block grace period. The demo policy." },
} as const;
type PolicyKey = keyof typeof POLICY;
const STATES = ["ACTIVE", "PENDING_APPROVAL", "TRIGGERED", "RELEASED", "CANCELLED", "COMPROMISED"];
const STATE_TONE: Record<string, Tone> = { ACTIVE: "ok", PENDING_APPROVAL: "warn", TRIGGERED: "danger", RELEASED: "ok", CANCELLED: "muted", COMPROMISED: "danger" };
const nice = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace("_", " ");

export function PlansPage({ id, query }: { id?: string; query?: URLSearchParams }) {
  if (id === "new") return (
    <div className="space-y-8">
      <Back />
      <div><Display>Seal the escape today.<br /><span className="text-ink/45">Released only when you say.</span></Display><Sub className="max-w-lg">Pick keepers, a threshold and the triggers. Pre-signing and sealing happen in the local casa process.</Sub></div>
      <CreatePlanForm prefill={query} onCreated={(pid) => go("plans", pid)} />
    </div>
  );
  if (id) return <div className="space-y-8"><Back /><PlanDetail planId={id} /></div>;
  return <PlanIndex />;
}

const Back = () => <a href={href("plans")} className="inline-flex items-center gap-2 text-[13px] text-ink/60 hover:text-text"><span aria-hidden>←</span> All plans</a>;

function PlanIndex() {
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<PlanSummary[]>("/api/plans") });
  return (
    <div className="space-y-16">
      <section className="grid gap-12 md:grid-cols-[1.1fr_1fr]">
        <div>
          <Display>Seal the escape today.<br /><span className="text-ink/45">Released only when you say.</span></Display>
          <p className="mt-6 max-w-md text-[16px] leading-relaxed text-ink/60">
            Released only by your ML-DSA-87 panic, a missed heartbeat, or the Coalmine canary. Keepers can broadcast it. They can never redirect it.
          </p>
          <div className="mt-8 max-w-md">
            <Steps items={[
              ["Pre-sign", "Each coin is paired with an output to your harbor, signed once."],
              ["Seal", "AES-256-GCM, the key split 3-of-5 and sealed to keepers with ML-KEM."],
              ["Release", "Nothing moves until a trigger. Then any three keepers can open it."],
            ]} />
          </div>
        </div>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-text">Your plans <span className="ml-1 font-mono text-[12px] text-ink/60">{plans.data?.length ?? ""}</span></span>
            <Button tone="primary" onClick={() => go("plans", "new")} arrow>New plan</Button>
          </div>
          {plans.data?.length ? plans.data.map((p) => (
            <a key={p.planId} href={href("plans", p.planId)}
              className="flex w-full items-center justify-between gap-3 rounded-panel border border-edge bg-card px-4 py-3.5 text-left transition hover:border-ink/20 hover:bg-panel">
              <span><span className="block text-[14px] text-text">{POLICY[p.policy as PolicyKey]?.label ?? p.policy}</span><span className="font-mono text-[11px] text-dim">{short(p.planId, 4)}{p.createdAt ? ` · ${new Date(p.createdAt).toLocaleDateString()}` : ""}</span></span>
              <span className="flex gap-1.5">{p.demo && <DemoChip />}<Pill>{p.triggers.map((t) => t.toLowerCase()).join(" · ")}</Pill></span>
            </a>
          )) : plans.isLoading ? <Panel className="breathe text-[13px] text-muted">Loading plans…</Panel> : <Panel className="text-[13px] text-muted">No plans yet. Seal your first one.</Panel>}
          <ErrorLine error={plans.error} />
        </div>
      </section>
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-full border border-edge bg-panel p-1">
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`rounded-full px-3.5 py-1.5 text-[12px] transition ${value === v ? "bg-chip text-text" : "text-muted hover:text-text"}`}>{l}</button>
      ))}
    </div>
  );
}

// Landing-page picker → form: "#/app/plans/new?trigger=panic&k=3".
const TRIGGER_PARAM: Record<string, string> = { panic: "PANIC", heartbeat: "HEARTBEAT", coalmine: "RUNG", rung: "RUNG" };
function fromQuery(q?: URLSearchParams) {
  const t = TRIGGER_PARAM[(q?.get("trigger") ?? "").toLowerCase()];
  const k = Number(q?.get("k"));
  return { triggers: t ? [t] : ["PANIC"], threshold: Number.isInteger(k) && k >= 2 && k <= 5 ? k : 3 };
}

function CreatePlanForm({ onCreated, prefill }: { onCreated: (id: string) => void; prefill?: URLSearchParams }) {
  const qc = useQueryClient();
  const readOnly = useReadOnly();
  const keepers = useQuery({ queryKey: ["keepers"], queryFn: () => api<Keeper[]>("/api/keepers") });
  const coalmine = useQuery({ queryKey: ["coalmine"], queryFn: () => api<{ rungs: Rung[] }>("/api/coalmine") });
  const usable = useMemo(() => (keepers.data ?? []).filter((k) => k.active && k.cardValid && k.name), [keepers.data]);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const selected = chosen ?? usable.slice(0, 5).map((k) => k.name!);
  const initial = useMemo(() => fromQuery(prefill), [prefill]);
  const [threshold, setThreshold] = useState(initial.threshold);
  const [policy, setPolicy] = useState<PolicyKey>("MONITOR");
  const [triggers, setTriggers] = useState<string[]>(initial.triggers);
  const [demo, setDemo] = useState(false);
  const [heartbeat, setHeartbeat] = useState(604800);
  const [rungId, setRungId] = useState("1");
  const [fee, setFee] = useState("1.5");
  const identity = useQuery({ queryKey: ["identity"], queryFn: () => api<Identity>("/api/identity") });
  const perShare = Number(identity.data?.params?.minFeePerShareQor ?? "0.1");
  const minFee = Math.round(perShare * threshold * 1e6) / 1e6;
  const create = useMutation({
    // A plan is labelled demo only when the owner ticks the box (older servers read demoLabel).
    mutationFn: () => post<{ planId: string }>("/api/plans", { keepers: selected, threshold, policy, triggers, heartbeatSeconds: heartbeat, rungId, feeQor: fee, ...(demo ? { demo: true, demoLabel: true } : {}) }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["plans"] }); onCreated(r.planId); },
  });
  const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
  const valid = selected.length >= threshold && threshold >= 2 && triggers.length > 0 && Number(fee) >= minFee;

  return (
    <Card title="New plan" right={<span className="font-mono text-[12px] text-dim">{threshold} of {selected.length}</span>}>
      <form className="grid gap-8 lg:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div className="space-y-2">
          <div className="text-[12px] text-muted">Keepers: bonded, card and ML-KEM key verified on chain</div>
          {(keepers.data ?? []).map((k) => {
            const ok = k.active && k.cardValid && !!k.name;
            const on = !!k.name && selected.includes(k.name);
            return (
              <label key={k.address} className={`flex cursor-pointer items-center justify-between gap-3 rounded-panel border px-4 py-3 transition ${on ? "border-seam bg-shade" : "border-edge bg-panel"} ${ok ? "" : "cursor-not-allowed opacity-40"}`}>
                <span className="flex items-center gap-3">
                  <input type="checkbox" className="accent-[#83632A]" disabled={!ok} checked={on} onChange={() => setChosen(toggle(selected, k.name!))} />
                  <span className="text-[14px] text-text">{k.name ?? "unknown"}</span>
                  <span className="hidden whitespace-nowrap font-mono text-[11px] text-dim sm:inline">{short(k.address, 4)}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {k.slashed ? <Pill tone="danger">Slashed</Pill> : <>
                    <Pill tone={k.cardValid ? "ok" : "danger"}>Card {k.cardValid ? "✓" : "✗"}</Pill>
                    <Pill tone={k.kemMatches ? "ok" : "danger"}>ML-KEM {k.kemMatches ? "✓" : "✗"}</Pill>
                    <span className="ml-1 hidden whitespace-nowrap font-mono text-[11px] text-muted sm:inline">{k.bond} QOR</span>
                  </>}
                </span>
              </label>
            );
          })}
        </div>
        <div className="space-y-6">
          <Field label="Threshold" hint={`${threshold} of ${selected.length} keepers must post their share to release the plan.`}>
            <div className="flex items-center gap-2">
              <Button tone="plain" aria-label="lower threshold" onClick={() => setThreshold(Math.max(2, threshold - 1))}>−</Button>
              <span className="w-16 text-center font-mono text-[16px]" aria-live="polite">{threshold} / {selected.length}</span>
              <Button tone="plain" aria-label="raise threshold" onClick={() => setThreshold(Math.min(selected.length, threshold + 1))}>+</Button>
            </div>
          </Field>
          <Field label="When the Coalmine canary breaks" hint={POLICY[policy].help}>
            <Segmented label="policy" value={policy} onChange={setPolicy} options={Object.entries(POLICY).map(([k, v]) => [k as PolicyKey, v.label])} />
          </Field>
          <Field label="Triggers">
            <div className="flex flex-wrap gap-1.5">
              {[["PANIC", "Panic"], ["HEARTBEAT", "Missed heartbeat"], ["RUNG", "Coalmine rung"]].map(([t, l]) => (
                <button key={t} type="button" aria-pressed={triggers.includes(t)} onClick={() => setTriggers(toggle(triggers, t))}
                  className={`rounded-full border px-3.5 py-1.5 text-[12px] ${triggers.includes(t) ? "border-seam bg-shade text-text" : "border-edge text-muted hover:text-text"}`}>{l}</button>
              ))}
            </div>
          </Field>
          {triggers.includes("HEARTBEAT") && (
            <Field label="Heartbeat">
              <select className={inputCls} value={heartbeat} onChange={(e) => setHeartbeat(Number(e.target.value))}>
                <option value={600}>10 minutes (demo)</option><option value={86400}>1 day</option><option value={604800}>7 days</option>
              </select>
            </Field>
          )}
          {triggers.includes("RUNG") && (
            <Field label="Coalmine rung">
              <select className={inputCls} value={rungId} onChange={(e) => setRungId(e.target.value)}>
                {(coalmine.data?.rungs ?? []).map((r) => <option key={r.rungId} value={r.rungId} disabled={r.state === "BROKEN"}>Rung {r.rungId} · {r.bits}-bit · {nice(r.state)}{r.backup ? " · backup" : ""}</option>)}
              </select>
            </Field>
          )}
          <Field label="Keeper fee pool (QOR)" hint={`At least ${minFee} QOR, ${perShare} per share (read from CasaPlans). Unspent fees come back to you.`}>
            <input className={inputCls} value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" />
          </Field>
          <label className="flex items-start gap-3 text-[13px] text-text">
            <input type="checkbox" className="mt-0.5 accent-[#83632A]" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
            <span>Label this plan as a demo<span className="block text-[11px] text-dim">Shown with a Demo tag everywhere it appears. Off for a real plan.</span></span>
          </label>
        </div>
        <div className="lg:col-span-2">
          <Button type="submit" tone="primary" arrow disabled={readOnly || !valid || create.isPending}>{create.isPending ? "Pre-signing, sealing, sending…" : "Seal plan"}</Button>
          {readOnly && <p className="mt-3 text-[12px] text-dim">{READ_ONLY_NOTE}</p>}
          <ErrorLine error={create.error} />
        </div>
      </form>
    </Card>
  );
}

type Act = "heartbeat" | "panic" | "approve" | "cancel" | "revoke";
type OwnerAct = Exclude<Act, "revoke">;
type Done = { action: Act; hash?: string; link?: string };
type Message = { messageHex: string; signatureBytes: number; warning?: string };
const DONE_LABEL: Record<Act, string> = { heartbeat: "Heartbeat", panic: "Panic", approve: "Approval", cancel: "Cancel", revoke: "Revocation" };
const SOFT_CANCEL = "Cancel is soft. Honest keepers stop and the plan closes, but the pre-signed Bitcoin transaction stays valid until its source coins are spent. Use Revoke on Bitcoin for a hard stop.";

const fetchMessage = (planId: string, a: OwnerAct) => api<Message>(`/api/plans/${planId}/message?action=${a}`);

async function revoke(planId: string): Promise<Done> {
  const r = await post<RevokeResult>(`/api/plans/${planId}/revoke`, { confirm: true });
  // Older servers answer 200 { revoked: false, reason }: that is a failure, not a revocation.
  if (r.revoked === false || !r.txid) throw new ApiError("NOTHING_TO_REVOKE", r.reason ?? "nothing was broadcast", 409);
  return { action: "revoke", hash: r.txid, link: r.link ?? `${MEMPOOL}/tx/${r.txid}` };
}

function ActionResultLine({ d, planLink }: { d: Done; planLink: string | null }) {
  if (d.action === "revoke") return (
    <div role="status" className="mt-4 flex flex-wrap items-center gap-3 rounded-panel border border-warn/30 bg-warn/[0.05] px-4 py-3 text-[13px]">
      <Pill tone="warn">Broadcast · not final until it confirms</Pill>
      {d.hash && <ChainLink value={d.hash} kind="tx" chain="btc" n={8} />}
      {d.link && <a href={d.link} target="_blank" rel="noreferrer" className="text-[12px] text-ink/70 underline decoration-ink/20 underline-offset-4 hover:text-text">Watch it on mempool.space</a>}
    </div>
  );
  return (
    <div role="status" className="mt-4 flex flex-wrap items-center gap-3 rounded-panel border border-seam bg-shade/60 px-4 py-3 text-[13px]">
      <Pill tone="ok">{DONE_LABEL[d.action]} signed and sent</Pill>
      {d.hash ? <ChainLink value={d.hash} kind="tx" n={8} /> : null}
      {(d.link ?? (!d.hash ? planLink : null)) && <a href={(d.link ?? planLink)!} target="_blank" rel="noreferrer" className="text-[12px] text-ink/70 underline decoration-ink/20 underline-offset-4 hover:text-text">View on the explorer</a>}
    </div>
  );
}

function shareLabel(k: PlanView["keepers"][number], readOnly: boolean) {
  if (k.leaked) return "Leaked · slashed";
  if (k.posted) return "Share posted";
  if (k.acked === true) return "Envelope checked";
  if (k.acked === false) return "Not checked yet";
  // null: the local keeper did not answer; undefined (or the read-only preview): nobody reported.
  if (k.acked === null && !readOnly) return "Keeper offline";
  return "Not reported";
}

function PlanDetail({ planId }: { planId: string }) {
  const qc = useQueryClient();
  const readOnly = useReadOnly();
  const plan = useQuery({ queryKey: ["plan", planId], queryFn: () => api<PlanView>(`/api/plans/${planId}`), refetchInterval: 5000 });
  const [confirm, setConfirm] = useState<Act | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const message = useQuery({
    queryKey: ["message", planId, confirm],
    queryFn: () => fetchMessage(planId, confirm as OwnerAct),
    enabled: !!confirm && confirm !== "revoke",
    gcTime: 0, retry: false,
  });
  const act = useMutation({
    mutationFn: async (a: Act): Promise<Done> => {
      if (a === "revoke") return revoke(planId);
      // Heartbeat is one click: fetch the exact message, then sign it. Every other action signs the
      // message the dialog showed; the server answers 409 MESSAGE_CHANGED if it moved meanwhile.
      const hex = a === "heartbeat" ? (await fetchMessage(planId, a)).messageHex : message.data?.messageHex;
      if (!hex) throw new ApiError("NO_MESSAGE", "the message to sign has not loaded yet", 0);
      const r = await post<ActionResult>(`/api/plans/${planId}/${a}`, { confirm: true, messageHex: hex });
      return { action: a, hash: r.txHash, link: r.link };
    },
    onSuccess: (d) => {
      setDone(d); setConfirm(null); setNotice(null);
      qc.invalidateQueries({ queryKey: ["plan", planId] });
      qc.invalidateQueries({ queryKey: ["plans"] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "MESSAGE_CHANGED" && confirm && confirm !== "revoke") {
        setNotice("The plan changed since this message was shown. Check the new message below, then sign again.");
        void message.refetch();
      }
    },
  });
  useEffect(() => { if (!confirm) setNotice(null); }, [confirm]);
  const p = plan.data;
  if (!p) return <Card title="Plan"><p className="breathe text-[13px] text-muted">Loading…</p><ErrorLine error={plan.error} /></Card>;
  const can = readOnly ? { heartbeat: false, panic: false, approve: false, cancel: false, revoke: false } : {
    heartbeat: p.triggers.includes("HEARTBEAT") && ["ACTIVE", "PENDING_APPROVAL"].includes(p.state),
    panic: ["ACTIVE", "PENDING_APPROVAL"].includes(p.state),
    approve: p.state === "PENDING_APPROVAL",
    cancel: ["ACTIVE", "PENDING_APPROVAL"].includes(p.state) || (p.state === "TRIGGERED" && p.sharesPosted < p.threshold),
    revoke: p.state !== "RELEASED",
  };
  const open = (a: Act) => { act.reset(); setDone(null); if (a === "heartbeat") act.mutate(a); else setConfirm(a); };
  const released = p.state === "RELEASED";
  const changed = act.error instanceof ApiError && act.error.code === "MESSAGE_CHANGED";
  const msgReady = !!message.data && !message.isFetching;

  return (
    <div className="space-y-6">
      <Card glow title={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">Plan <span className="font-mono text-[12px] font-normal text-text/90" title={p.planId}>{short(p.planId, 6)}</span><Copy value={p.planId} />{p.link && <a href={p.link} target="_blank" rel="noreferrer" className="text-[12px] font-normal text-ink/60 underline decoration-ink/15 underline-offset-4 hover:text-text">creation tx</a>}</span>}
        right={<span className="flex flex-wrap items-center justify-end gap-1.5"><a href={href("live", p.planId)} className="mr-2 text-[12px] text-ink/60 underline decoration-ink/15 underline-offset-4 hover:text-text">Watch live</a>{p.demo && <DemoChip />}<Pill tone={STATE_TONE[p.state] ?? "muted"}>{nice(p.state)}</Pill></span>}>
        <ol className="flex flex-wrap gap-1.5" aria-label="plan state">
          {STATES.map((s) => (
            <li key={s} aria-current={s === p.state ? "step" : undefined}
              className={`rounded-full border px-3 py-1 text-[11px] ${s === p.state ? "border-seam bg-shade text-brass" : "border-edge text-dim"}`}>{nice(s)}</li>
          ))}
        </ol>
        <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-3 md:grid-cols-4">
          {[
            ["Policy", POLICY[p.policy as PolicyKey]?.label ?? p.policy],
            ["Triggers", p.triggers.map((t) => t.toLowerCase()).join(" · ")],
            ["Threshold", `${p.threshold} of ${p.n}`],
            ["Fee pool", `${p.feePool} QOR`],
            ...(p.triggers.includes("HEARTBEAT") ? [["Last heartbeat", new Date(p.lastHeartbeat * 1000).toLocaleString()]] : []),
            ...(p.state === "TRIGGERED" ? [["Release from block", p.releaseNotBefore]] : []),
          ].map(([k, v]) => (<div key={k} className="min-w-0"><dt className="text-[12px] text-muted">{k}</dt><dd className="mt-0.5 break-words font-mono text-[13px] text-text">{v}</dd></div>))}
        </dl>
      </Card>

      <Card title="Keeper shares" right={<span className="font-mono text-[12px] text-dim">{p.sharesPosted} / {p.threshold} posted</span>}>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5">
          {p.keepers.map((k) => {
            const dot = k.leaked ? "text-danger" : k.posted ? "text-brass" : k.acked ? "text-text/80" : "text-dim";
            return (
              <div key={k.address} className={`min-w-0 rounded-panel border px-3.5 py-3 ${k.leaked ? "border-danger/40" : "border-edge"} bg-tile`}>
                <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-dim"><span>{String(k.idx + 1).padStart(2, "0")}</span><ChainLink value={k.address} kind="address" n={3} /></div>
                <div className="mt-2 flex items-baseline gap-2"><span className="text-[14px] text-text">{k.name ?? `#${k.idx}`}</span><span className={`font-mono tracking-[0.25em] ${dot}`} aria-hidden>••••••</span></div>
                <div className="mt-1 text-[11px] text-muted">{shareLabel(k, readOnly)}</div>
              </div>
            );
          })}
        </div>
        <p className="mt-4 font-mono text-[12px] text-dim">{released ? "Released: the shares are public on chain." : p.state === "COMPROMISED" ? "Compromised: re-seal with a new key and keeper set." : "Sealed until a trigger."}</p>
      </Card>

      <Card title="Outputs, fixed when the plan was sealed">
        {p.outputs.length === 0 && <p className="py-2 text-[13px] text-muted">{released ? "This server did not report the released outputs; the commitment below is what they were checked against." : "The outputs are inside the sealed bundle; only their commitment is public until release."}</p>}
        <ul className="divide-y divide-ink/5">
          {p.outputs.map((o, i) => (
            <li key={i} className="flex items-center justify-between gap-3 py-3">
              <span className="flex min-w-0 items-center gap-3"><span className="font-mono text-[11px] text-dim">{String(i).padStart(2, "0")}</span><ChainLink value={o.address} kind="address" chain="btc" n={10} /></span>
              <span className="shrink-0 font-mono text-[14px] text-text">{Number(o.value).toLocaleString()} <span className="text-[11px] text-dim">sats</span></span>
            </li>
          ))}
        </ul>
        <Panel className="mt-3"><div className="text-[12px] text-muted">outputsCommitment</div><div className="mt-0.5 break-all font-mono text-[11px] text-text/80">{p.outputsCommitment}</div></Panel>
        {p.execution.txid && <p className="mt-3 text-[13px] text-muted">Executed <ChainLink value={p.execution.txid} kind="tx" chain="btc" /> · {p.execution.confirmations} confirmation(s)</p>}
        {p.revocation?.txid && (
          <p className="mt-3 text-[13px] text-muted">
            Revocation <ChainLink value={p.revocation.txid} kind="tx" chain="btc" /> · {p.revocation.confirmedAt ? <span className="text-brass">confirmed: the pre-signed escape is now invalid</span> : <span>broadcast, not final until it confirms</span>}
          </p>
        )}
      </Card>

      <Card title="Sign" right={<span className="text-[12px] text-dim">ML-DSA-87, in the local casa process</span>}>
        <div className="flex flex-wrap gap-2">
          <Button tone="primary" onClick={() => open("heartbeat")} disabled={!can.heartbeat || act.isPending}>{act.isPending && act.variables === "heartbeat" ? "Signing…" : "Heartbeat"}</Button>
          <Button tone="warn" onClick={() => open("approve")} disabled={!can.approve || act.isPending}>Approve</Button>
          <Button tone="danger" onClick={() => open("panic")} disabled={!can.panic || act.isPending}>Panic</Button>
          <Button tone="plain" onClick={() => open("cancel")} disabled={!can.cancel || act.isPending}>Cancel</Button>
          <Button tone="ghost" onClick={() => open("revoke")} disabled={!can.revoke || act.isPending}>Revoke on Bitcoin</Button>
        </div>
        <p className="mt-4 text-[12px] text-dim">{readOnly ? READ_ONLY_NOTE : "Nothing leaves until you sign. Cancel is soft: it stops honest keepers, but only a revoke on Bitcoin makes the pre-signed transaction invalid."}</p>
        {done && <ActionResultLine d={done} planLink={p.link} />}
        <ErrorLine error={!confirm && act.error} />
      </Card>

      {confirm && (
        <ConfirmDialog
          title={confirm === "revoke" ? "Revoke on Bitcoin" : `${confirm.charAt(0).toUpperCase()}${confirm.slice(1)}: sign with ML-DSA-87`}
          confirmLabel={confirm === "revoke" ? "Broadcast revocation" : "Sign and send"}
          busyLabel={confirm === "revoke" ? "Broadcasting…" : "Signing…"}
          tone={confirm === "panic" ? "danger" : "primary"}
          busy={act.isPending}
          confirmDisabled={confirm !== "revoke" && !msgReady}
          onCancel={() => { setConfirm(null); act.reset(); }}
          onConfirm={() => act.mutate(confirm)}
          body={confirm === "revoke" ? (
            <>
              <p>Spends every source UTXO of this plan to a fresh address with SIGHASH_ALL. Once that transaction confirms, the pre-signed evacuation can never be broadcast. This is the only real revocation.</p>
              <p className="text-warn">It is not final when it is broadcast: watch it until it confirms.</p>
              <ErrorLine error={act.error} />
            </>
          ) : (
            <>
              {confirm === "cancel" && <p>{SOFT_CANCEL}</p>}
              {confirm === "cancel" && message.data?.warning && <p className="text-warn">{message.data.warning}</p>}
              {confirm === "panic" && <p>Triggers the plan now, with no grace period. Keepers will post their shares and move the coins to your harbor.</p>}
              {confirm === "approve" && <p>Approves the release this plan is waiting for. Keepers then post their shares and broadcast the escape to your harbor.</p>}
              {notice && <p role="status" className="rounded-panel border border-warn/30 bg-warn/[0.05] px-3 py-2 text-warn">{notice}</p>}
              <div>
                <div className="mb-1 text-[12px] text-muted">Exact message (CasaPlans.ownerMessageFor)</div>
                <Panel><pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-text/90">{message.data?.messageHex ?? (message.isError ? "—" : "Loading…")}</pre></Panel>
              </div>
              <p className="font-mono text-[12px] text-dim">Signature: ML-DSA-87, {message.data?.signatureBytes ?? 4627} bytes</p>
              <ErrorLine error={message.error} />
              {!changed && <ErrorLine error={act.error} />}
            </>
          )}
        />
      )}
    </div>
  );
}
