// The judges' demo: a second Casa app (same frame) whose pages replay the real testnet runs of
// 2 December 2026. No keys, no token, no wallet. Every hash links to the explorer; live state is read
// where possible (mempool.space, and the read-only API when it is reachable).
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, short, type PlanView } from "../api";
import { Frame, type NavItem } from "../components/Frame";
import { Pill } from "../components/ui";
import { Guilloche, PillLink, Ruler, TwoTone } from "../components/ornament";
import { Canary, Check, Close, Doc, Ext, Grid, KeyIcon, Lock, People, Play, Pulse, Shield } from "../components/icons";
import { demoHref, href, type DemoPage } from "../router";
import { ALL_TXS, CONTRACTS, E1, E2, E3, E4, HARBOR, HARBOR2, KEEPERS, MA, MS, OWNER, QA, QX, SOURCE, type Step } from "./data";

const GROUPS: [string, NavItem[]][] = [
  ["Demo", [{ key: "overview", label: "Overview", icon: Grid, href: demoHref("overview") }]],
  ["Real runs", [
    { key: "escape", label: "Panic escape · E1", icon: Pulse, href: demoHref("escape") },
    { key: "coalmine", label: "Coalmine escape · E2", icon: Canary, href: demoHref("coalmine") },
    { key: "leak", label: "Leak slashed · E3", icon: Shield, href: demoHref("leak") },
    { key: "forgery", label: "Forgery refused · E4", icon: KeyIcon, href: demoHref("forgery") },
  ]],
  ["Proof", [
    { key: "txs", label: "Every transaction", icon: Doc, href: demoHref("txs") },
    { key: "keepers", label: "Keepers", icon: People, href: demoHref("keepers") },
  ]],
];
const TITLE: Record<DemoPage, string> = { overview: "Overview", escape: "Panic escape · E1", coalmine: "Coalmine escape · E2", leak: "Leak slashed · E3", forgery: "Forgery refused · E4", txs: "Every transaction", keepers: "Keepers" };
const H = "text-[35px] leading-[1.06] md:text-[48px]";

const TxLink = ({ hash, chain = "QoreChain", n = 6, className = "" }: { hash: string; chain?: string; n?: number; className?: string }) => (
  <a href={chain === "Bitcoin signet" ? MS(hash) : QX(hash)} target="_blank" rel="noreferrer"
    className={`inline-flex items-center gap-1.5 font-mono text-[12px] text-ink/80 underline decoration-ink/15 underline-offset-4 hover:text-ink hover:decoration-ink ${className}`}>
    {short(hash, n)}<Ext className="h-3 w-3 opacity-50" />
  </a>
);
const ChainPill = ({ chain }: { chain: string }) => (
  <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${chain === "Bitcoin signet" ? "bg-gold/25 text-brass" : chain === "QoreChain" ? "bg-ink text-white" : "bg-ink/[0.06] text-ink/60"}`}>{chain}</span>
);
const Pass = () => <span className="inline-flex items-center gap-1 rounded-full bg-gold px-2.5 py-0.5 text-[11px] font-semibold text-ink"><Check className="h-3 w-3" />PASS</span>;

/** Live plan state from the read-only API, when it is reachable (hosted preview). */
function useLivePlan(planId: string) {
  return useQuery({ queryKey: ["demo-plan", planId], queryFn: () => api<PlanView>(`/api/plans/${planId}`), retry: false, staleTime: 60_000 });
}
const LiveState = ({ planId }: { planId: string }) => {
  const q = useLivePlan(planId);
  if (!q.data) return null;
  return <span className="inline-flex items-center gap-1.5 text-[12px] text-ink/60"><span className="h-1.5 w-1.5 rounded-full bg-gold" />read live from chain: <span className="font-medium text-ink">{q.data.state.toLowerCase()}</span></span>;
};

interface MempoolTx { fee: number; weight: number; vin: { prevout: { scriptpubkey_address?: string; value: number } }[]; vout: { scriptpubkey_address?: string; value: number }[]; status: { confirmed: boolean; block_height?: number; block_time?: number } }
function useEvac(txid: string, block: number) {
  const tx = useQuery({ queryKey: ["demo-evac", txid], queryFn: () => fetch(`https://mempool.space/signet/api/tx/${txid}`).then((r) => r.json()) as Promise<MempoolTx>, retry: 1, staleTime: 60_000 });
  const tip = useQuery({ queryKey: ["demo-tip"], queryFn: () => fetch("https://mempool.space/signet/api/blocks/tip/height").then((r) => r.text()).then(Number), refetchInterval: 60_000, retry: 1 });
  const height = tx.data?.status.block_height ?? block;
  const confirmations = tip.data ? tip.data - height + 1 : null;
  return { tx: tx.data, confirmations, live: !!tx.data };
}

// ---------------- pages ----------------

function Overview() {
  const runs = [
    { page: "escape" as DemoPage, id: "E1", title: "Panic escape", line: "An exposed signet coin moved to a fresh harbor after an ML-DSA-87 panic and three keeper shares.", stat: "10,000 sats", statLabel: "confirmed at the harbor", dark: true },
    { page: "coalmine" as DemoPage, id: "E2", title: "Coalmine escape", line: "A public curve puzzle was solved on chain. The plan's policy fired by itself and the keepers moved the coins.", stat: "7,236,808 sats", statLabel: "confirmed at a fresh harbor" },
    { page: "leak" as DemoPage, id: "E3", title: "Leaking keeper slashed", line: "A keeper published its share early. One transaction proved it, compromised the plan and burned its bond.", stat: "0.2 → 0 QOR", statLabel: "keeper bond burned, paid to nobody" },
    { page: "forgery" as DemoPage, id: "E4", title: "Forged panics refused", line: "Random post-quantum keys, classical-only signatures and replays all bounced off the contract.", stat: "4 refused", statLabel: "forged or replayed actions" },
  ];
  return (
    <div className="space-y-14">
      <section className="grid items-center gap-10 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <TwoTone as="h1" a="Real runs, for the judges." b="Every hash is on chain. Check any of them." className={H} />
          <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-ink/65">
            On 2 December 2026 Casa ran its end-to-end tests on QoreChain's <span className="font-mono text-[14px]">qorechain-diana</span> testnet and Bitcoin signet.
            This demo replays them with the real transactions. No wallet, keys or token needed.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <PillLink href={demoHref("escape")}>Watch the escape</PillLink>
            <PillLink tone="light" href={demoHref("txs")}>Every transaction</PillLink>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[380px]">
          <Guilloche size={380} className="!h-auto !w-full aspect-square">
            <div className="font-display text-[52px] font-medium leading-none tracking-[-0.04em] text-ink">4 / 4</div>
            <div className="mt-2 text-[14px] text-ink/60">live tests passed</div>
            <div className="mt-3"><Pill tone="ok">E1 · E2 · E3 · E4</Pill></div>
          </Guilloche>
        </div>
      </section>

      <dl className="grid grid-cols-2 border-y border-edge lg:grid-cols-4">
        {[["4,627 B", "ML-DSA-87 panic signature, verified on chain"], ["5 × 1,786 B", "ML-KEM-1024 sealed shares"], ["834 sats", "fee paid by the keeper, not the owner"], ["0", "outputs changed by any keeper"]].map(([v, l], i) => (
          <div key={l} className={`py-6 ${i ? "lg:border-l lg:border-edge lg:pl-7" : ""} ${i % 2 ? "border-l border-edge pl-5 lg:pl-7" : ""}`}>
            <dt className="font-display text-[29px] font-medium leading-none tracking-[-0.03em] text-ink md:text-[35px]">{v}</dt>
            <dd className="mt-2 text-[14px] text-ink/60">{l}</dd>
          </div>
        ))}
      </dl>

      <section className="grid gap-3 md:grid-cols-2">
        {runs.map((r) => (
          <a key={r.id} href={demoHref(r.page)} className={`lift group flex min-h-[300px] flex-col justify-between rounded-2xl p-6 ${r.dark ? "bg-night text-white" : "border border-edge bg-card text-ink"}`}>
            <div>
              <div className="flex items-center justify-between"><span className={`font-mono text-[12px] ${r.dark ? "text-white/60" : "text-ink/60"}`}>{r.id}</span><Pass /></div>
              <div className="mt-6 font-display text-[26px] font-medium tracking-[-0.025em]">{r.title}</div>
              <p className={`mt-2 text-[15px] leading-relaxed ${r.dark ? "text-white/65" : "text-ink/65"}`}>{r.line}</p>
            </div>
            <div className="mt-6 flex items-end justify-between">
              <div><div className="font-display text-[31px] font-medium leading-none tracking-[-0.03em]">{r.stat}</div><div className={`mt-1 text-[13px] ${r.dark ? "text-white/60" : "text-ink/60"}`}>{r.statLabel}</div></div>
              <span className={`flex h-9 w-9 items-center justify-center rounded-full ${r.dark ? "bg-gold text-ink" : "bg-ink text-white"}`}><Play className="h-4 w-4" /></span>
            </div>
          </a>
        ))}
      </section>

      <section className="grid gap-3 md:grid-cols-[1fr_1.3fr]">
        <div className="rounded-2xl border border-edge bg-card p-6">
          <div className="flex items-center gap-3 font-display text-[24px] font-medium tracking-[-0.025em] text-ink"><Canary className="h-6 w-6" />Coalmine rungs</div>
          <ul className="mt-4 space-y-2.5 text-[14px] leading-relaxed text-ink/65">
            <li className="flex justify-between gap-4"><span>Rungs 1 and 2</span><span className="font-medium text-ink">not activated, kept for the recording</span></li>
            <li className="flex justify-between gap-4"><span>Rung 3 (test)</span><a href={QA(E2.rung)} target="_blank" rel="noreferrer" className="font-medium text-ink underline decoration-ink/15 underline-offset-4">broken in E2</a></li>
          </ul>
          <p className="mt-4 text-[13px] text-ink/60">40-bit classical benchmarks, not quantum results.</p>
        </div>
        <div className="rounded-2xl bg-card p-6">
          <div className="text-[17px] font-medium text-ink">How to read this demo</div>
          <ol className="mt-4 space-y-3 text-[14px] leading-relaxed text-ink/65">
            <li><span className="mr-2 font-mono text-ink/60">01</span>Open a run from the sidebar. Each step names who acted and on which chain.</li>
            <li><span className="mr-2 font-mono text-ink/60">02</span>Click any hash. QoreChain hashes open explore.qore.network; Bitcoin hashes open mempool.space.</li>
            <li><span className="mr-2 font-mono text-ink/60">03</span>Then open the real app: the same plans appear there, read live from the chain.</li>
          </ol>
          <PillLink tone="light" href={href("plans")} className="mt-5">Open the app</PillLink>
        </div>
      </section>
    </div>
  );
}

function Timeline({ steps, upto }: { steps: Step[]; upto: number }) {
  return (
    <ol className="relative space-y-3 before:absolute before:bottom-6 before:left-[19px] before:top-6 before:w-px before:bg-ink/10">
      {steps.map((s, i) => {
        const shown = i < upto;
        return (
          <li key={i} className={`relative grid grid-cols-[40px_1fr] gap-4 transition-all duration-500 motion-reduce:transition-none ${shown ? "opacity-100" : "translate-y-1 opacity-25"}`}>
            <span className={`relative z-10 flex h-10 w-10 items-center justify-center rounded-full text-[12px] font-semibold transition-colors duration-500 motion-reduce:transition-none ${shown ? (s.chain === "Bitcoin signet" ? "bg-gold text-ink" : "bg-ink text-white") : "bg-chip text-ink/60"}`}>{String(i + 1).padStart(2, "0")}</span>
            <div className="rounded-2xl border border-edge bg-card p-4 md:p-5">
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink/60"><span className="font-mono">{s.t}</span><span>·</span><span className="font-medium text-ink/70">{s.who}</span><ChainPill chain={s.chain} /></div>
              <div className="mt-2 text-[17px] font-medium text-ink">{s.title}</div>
              <p className="mt-1 text-[14px] leading-relaxed text-ink/60">{s.detail}</p>
              {s.tx && <div className="mt-3"><TxLink hash={s.tx} chain={s.chain} n={10} /></div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function useReplay(n: number) {
  const [upto, setUpto] = useState(n);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    if (upto >= n) { setPlaying(false); return; }
    const t = setTimeout(() => setUpto((u) => u + 1), 1100);
    return () => clearTimeout(t);
  }, [playing, upto, n]);
  const start = () => { setUpto(0); setPlaying(true); };
  return { upto, playing, start };
}

const SEGMENTS = (() => {
  const m = E1.panicMessage.slice(2);
  const parts: [string, string, number][] = [["Domain tag", "CASA:v1:", 8], ["Action", "PANIC", 5], ["Chain id", "9800", 32], ["Verifier: CasaPlans", "0x6AEF…7c6d", 20], ["Plan id", short(E1.planId, 4), 32], ["Nonce", "0", 32]];
  let o = 0;
  return parts.map(([label, value, len]) => { const hex = m.slice(o * 2, (o + len) * 2); o += len; return { label, value, len, hex }; });
})();

type Row = { address: string; value: number; who: string };
type Run = typeof E1 | typeof E2;

/** Recorded rows, replaced by mempool.space's when it answers. */
function evacRows(run: Run, tx?: MempoolTx) {
  const ins: Row[] = tx ? tx.vin.map((v, i) => ({ address: v.prevout.scriptpubkey_address ?? "", value: v.prevout.value, who: run.evac.inputs[i]?.who ?? "" })) : run.evac.inputs;
  const outs: Row[] = tx ? tx.vout.map((v, i) => ({ address: v.scriptpubkey_address ?? "", value: v.value, who: run.evac.outputs[i]?.who ?? "" })) : run.evac.outputs;
  return { ins, outs };
}

function Certificate({ run, harbor, amount }: { run: Run; harbor: string; amount: number }) {
  const { tx, confirmations, live } = useEvac(run.evacTx, run.evacBlock);
  const { outs } = evacRows(run, tx);
  const unchanged = outs[0]?.address === harbor && outs[0]?.value === amount;
  return (
    <div className="relative overflow-hidden rounded-2xl bg-white p-6 text-ink">
      <div className="pointer-events-none absolute -right-36 -top-36 opacity-50"><Guilloche size={380} /></div>
      <div className="relative">
        <div className="flex items-center justify-between"><span className="text-[16px] font-medium">Certificate of evacuation</span>{live ? <Pill tone="ok">live</Pill> : <Pill>recorded</Pill>}</div>
        <div className="mt-6 text-[14px] text-ink/60">Your harbor has received</div>
        <div className="mt-1 font-display text-[55px] font-medium leading-none tracking-[-0.04em]">{amount.toLocaleString()}<span className="ml-2 text-[20px] text-ink/60">sats</span></div>
        <ul className="mt-6 divide-y divide-ink/10 border-y border-ink/10 text-[14px]">
          <li className="flex justify-between py-2.5"><span className="text-ink/60">From (exposed)</span><a className="font-mono text-[12px] underline decoration-ink/15 underline-offset-4" href={MA(SOURCE)} target="_blank" rel="noreferrer">{short(SOURCE, 5)}</a></li>
          <li className="flex justify-between py-2.5"><span className="text-ink/60">To (harbor)</span><a className="font-mono text-[12px] underline decoration-ink/15 underline-offset-4" href={MA(harbor)} target="_blank" rel="noreferrer">{short(harbor, 5)}</a></li>
          <li className="flex justify-between py-2.5"><span className="text-ink/60">Outputs</span><span className="font-medium">{unchanged ? "unchanged ✓" : "check"}</span></li>
          <li className="flex justify-between py-2.5"><span className="text-ink/60">Confirmations</span><span className="font-medium">{confirmations ? confirmations.toLocaleString() : `block ${run.evacBlock.toLocaleString()}`}</span></li>
        </ul>
        <div className="mt-4"><TxLink hash={run.evacTx} chain="Bitcoin signet" n={10} /></div>
      </div>
    </div>
  );
}

function EvacTx({ run }: { run: Run }) {
  const { tx, live } = useEvac(run.evacTx, run.evacBlock);
  const { ins, outs } = evacRows(run, tx);
  return (
    <section>
      <TwoTone a="The Bitcoin transaction." b="The keeper adds a fee. It can't touch your output." className="text-[26px] leading-tight md:text-[33px]" />
      <div className="mt-6 grid gap-3 md:grid-cols-2">
        {([["Inputs", ins], ["Outputs", outs]] as const).map(([t, rows]) => (
          <div key={t} className="rounded-2xl border border-edge bg-card p-5">
            <div className="text-[14px] font-medium text-ink">{t}</div>
            <ul className="mt-3 divide-y divide-ink/5">
              {rows.map((r, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0"><span className="block text-[13px] text-ink/60">{r.who}</span><a href={MA(r.address)} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-ink underline decoration-ink/15 underline-offset-4">{short(r.address, 6)}</a></span>
                  <span className={`shrink-0 font-mono text-[14px] ${i === 0 ? "font-semibold text-ink" : "text-ink/70"}`}>{r.value.toLocaleString()} sats</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[13px] text-ink/60">Fee {(tx?.fee ?? run.evac.fee).toLocaleString()} sats, paid from keeper k1's own coin. {live ? "Read live from mempool.space." : "Recorded values; mempool.space was unreachable."}</p>
    </section>
  );
}

const ReplayButton = ({ playing, start, label }: { playing: boolean; start: () => void; label: string }) => (
  <button type="button" onClick={start} disabled={playing} className="inline-flex items-center gap-3 rounded-full bg-ink py-1.5 pl-5 pr-1.5 text-[15px] font-medium text-white transition hover:bg-black disabled:opacity-60">
    {playing ? "Replaying…" : label}<span className="flex h-8 w-8 items-center justify-center rounded-full bg-gold text-ink"><Play className="h-4 w-4" /></span>
  </button>
);

const PqSealCard = ({ run }: { run: Run }) => (
  <div className="rounded-2xl border border-edge bg-card p-5">
    <div className="text-[14px] font-medium text-ink">Sealed with post-quantum encryption</div>
    <ul className="mt-3 space-y-1.5 text-[13px] text-ink/65">
      <li className="flex justify-between"><span>Encrypted bundle</span><span className="font-mono text-ink">{run.bundleBytes} B</span></li>
      <li className="flex justify-between"><span>ML-KEM-1024 envelopes</span><span className="font-mono text-ink">5 × 1,786 B</span></li>
      <li className="flex justify-between"><span>Threshold</span><span className="font-mono text-ink">3 of 5</span></li>
      <li className="flex justify-between gap-4"><span>Outputs commitment</span><span className="truncate font-mono text-ink">{short(run.outputsCommitment, 6)}</span></li>
    </ul>
  </div>
);

function Escape() {
  const { upto, playing, start } = useReplay(E1.steps.length);
  return (
    <div className="space-y-12">
      <section className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <TwoTone as="h1" a="A real escape, step by step." b="From panic to harbor, on two chains." className={H} />
          <div className="mt-4 flex flex-wrap items-center gap-3"><Pass /><span className="font-mono text-[12px] text-ink/60">plan {short(E1.planId, 6)}</span><span className="text-[12px] text-ink/60">ran on the v1.2 contracts</span></div>
        </div>
        <ReplayButton playing={playing} start={start} label="Replay the escape" />
      </section>

      <div className="grid gap-8 lg:grid-cols-[1.35fr_1fr]">
        <Timeline steps={E1.steps} upto={upto} />
        <div className="space-y-4 lg:sticky lg:top-[92px] lg:self-start">
          <Certificate run={E1} harbor={HARBOR} amount={10_000} />
          <PqSealCard run={E1} />
        </div>
      </div>
      <section className="rounded-2xl bg-night p-6 text-white md:p-8">
        <TwoTone dark a="The exact bytes the owner signed." b="129 bytes, one ML-DSA-87 signature." className="text-[26px] leading-tight md:text-[33px]" />
        <div className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          {SEGMENTS.map((s, i) => (
            <div key={s.label} className={`rounded-xl p-3 ${i === 1 ? "bg-gold text-ink" : "bg-night2"}`}>
              <div className={`text-[11px] ${i === 1 ? "text-ink/70" : "text-white/60"}`}>{s.label} · {s.len} B</div>
              <div className="mt-1 text-[14px] font-medium">{s.value}</div>
              <div className={`mt-2 break-all font-mono text-[10px] leading-snug ${i === 1 ? "text-ink/60" : "text-white/60"}`}>{s.hex.length > 24 ? `${s.hex.slice(0, 12)}…${s.hex.slice(-8)}` : s.hex}</div>
            </div>
          ))}
        </div>
        <p className="mt-5 text-[14px] text-white/65">Signature: 4,627 bytes of ML-DSA-87 (FIPS 204), checked on chain by the <span className="font-mono">pqcVerify</span> precompile against the owner's registered key. A stolen ECDSA key can't produce it.</p>
      </section>

      <EvacTx run={E1} />
    </div>
  );
}

function Coalmine() {
  const { upto, playing, start } = useReplay(E2.steps.length);
  const facts: [string, string][] = [["Rung", `#${E2.rungId}, 40-bit test curve`], ["Target P", E2.target], ["Answer d", E2.d], ["Solved in", `${E2.solveSeconds} s, baby-step giant-step`], ["Category", "CLASSICAL_BENCHMARK"]];
  return (
    <div className="space-y-12">
      <section className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <TwoTone as="h1" a="A canary breaks, the coins move." b="No panic, no owner online." className={H} />
          <div className="mt-4 flex flex-wrap items-center gap-3"><Pass /><span className="font-mono text-[12px] text-ink/60">plan {short(E2.planId, 6)}</span><LiveState planId={E2.planId} /><span className="text-[12px] text-ink/60">ran on the v1.4 contracts</span></div>
        </div>
        <ReplayButton playing={playing} start={start} label="Replay the trigger" />
      </section>

      <div className="grid gap-8 lg:grid-cols-[1.35fr_1fr]">
        <Timeline steps={E2.steps} upto={upto} />
        <div className="space-y-4 lg:sticky lg:top-[92px] lg:self-start">
          <Certificate run={E2} harbor={HARBOR2} amount={E2.amount} />
          <PqSealCard run={E2} />
        </div>
      </div>

      <section className="rounded-2xl bg-night p-6 text-white md:p-8">
        <TwoTone dark a="The puzzle that tripped the wire." b="An elliptic-curve key, broken on chain." className="text-[26px] leading-tight md:text-[33px]" />
        <dl className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {facts.map(([k, v], i) => (
            <div key={k} className={`rounded-xl p-3 ${i === 2 ? "bg-gold text-ink" : "bg-night2"}`}>
              <dt className={`text-[11px] ${i === 2 ? "text-ink/70" : "text-white/60"}`}>{k}</dt>
              <dd className="mt-1 break-all font-mono text-[13px] font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-5 text-[14px] text-white/65">
          A Coalmine rung is a public elliptic-curve key that anyone may try to break. The plan bound <a href={QA(E2.rung)} target="_blank" rel="noreferrer" className="font-mono underline decoration-white/30 underline-offset-4">rung {E2.rungId}</a> when it was created and said:
          if it breaks, evacuate. The contract checked d·G = P itself, so nobody can fake a break. This rung is deliberately tiny (40 bits) and was broken by an ordinary computer:
          it is a classical benchmark, not evidence of a quantum computer. Rungs 1 and 2 stay untouched for the recorded demo.
        </p>
      </section>

      <EvacTx run={E2} />
    </div>
  );
}

function Leak() {
  const { upto, playing, start } = useReplay(E3.steps.length);
  return (
    <div className="space-y-12">
      <section className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <TwoTone as="h1" a="A keeper leaks. It loses everything." b="Proven on chain in one transaction." className={H} />
          <div className="mt-4 flex flex-wrap items-center gap-3"><Pass /><span className="font-mono text-[12px] text-ink/60">plan {short(E3.planId, 6)}</span><LiveState planId={E3.planId} /></div>
        </div>
        <button type="button" onClick={start} disabled={playing} className="inline-flex items-center gap-3 rounded-full bg-ink py-1.5 pl-5 pr-1.5 text-[15px] font-medium text-white transition hover:bg-black disabled:opacity-60">
          {playing ? "Replaying…" : "Replay the leak"}<span className="flex h-8 w-8 items-center justify-center rounded-full bg-gold text-ink"><Play className="h-4 w-4" /></span>
        </button>
      </section>
      <div className="grid gap-8 lg:grid-cols-[1.35fr_1fr]">
        <Timeline steps={E3.steps} upto={upto} />
        <div className="space-y-4 lg:sticky lg:top-[92px] lg:self-start">
          <div className="rounded-2xl bg-panel p-6">
            <div className="flex items-start justify-between"><span className="text-[17px] font-medium text-ink">k5's bond</span><a href={QA(E3.leakerEvm)} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-ink/60 underline decoration-ink/15 underline-offset-4">{short(E3.leakerEvm, 4)}</a></div>
            <div className="mt-5 flex items-baseline gap-4 font-display font-medium tracking-[-0.04em]"><span className="text-[44px] text-ink/45 line-through decoration-2">0.2</span><span className="text-[88px] leading-none text-ink">0</span><span className="text-[19px] text-ink/60">QOR</span></div>
            <Ruler n={60} className="mt-5 text-ink" />
            <ul className="mt-5 space-y-2 text-[14px]">
              <li className="flex justify-between"><span className="text-ink/60">Plan</span><span className="font-medium text-danger">COMPROMISED</span></li>
              <li className="flex justify-between"><span className="text-ink/60">k5</span><span className="font-medium">deactivated for good</span></li>
              <li className="flex justify-between"><span className="text-ink/60">Bond</span><span className="font-medium">burned · paid to nobody</span></li>
              <li className="flex justify-between"><span className="text-ink/60">Fee pool</span><span className="font-medium">forfeited by the owner</span></li>
            </ul>
          </div>
          <div className="rounded-2xl border border-edge bg-card p-5 text-[14px] leading-relaxed text-ink/65">
            One share is useless on its own, but publishing it early is provable: it matches a commitment stored when the plan was sealed. That makes leaking expensive, and it covers cancelled plans too.
          </div>
        </div>
      </div>
    </div>
  );
}

function Forgery() {
  return (
    <div className="space-y-10">
      <section>
        <TwoTone as="h1" a="Forged panics bounce." b="Only the owner's post-quantum key can act." className={H} />
        <div className="mt-4 flex flex-wrap items-center gap-3"><Pass /><span className="font-mono text-[12px] text-ink/60">plan {short(E4.planId, 6)}</span><TxLink hash={E4.createTx} /><LiveState planId={E4.planId} /></div>
      </section>
      <div className="overflow-hidden rounded-2xl border border-edge bg-card">
        <div className="hidden grid-cols-[1.6fr_1fr_0.9fr_0.9fr] gap-4 border-b border-edge px-5 py-3 text-[12px] text-ink/60 md:grid"><span>Attempt</span><span>Who would try it</span><span>Contract answer</span><span className="text-right">Proof</span></div>
        <ul className="divide-y divide-ink/5">
          {E4.attempts.map((a) => (
            <li key={a.what} className="grid grid-cols-1 gap-2 px-5 py-4 md:grid-cols-[1.6fr_1fr_0.9fr_0.9fr] md:items-center md:gap-4">
              <span className="flex items-center gap-3 text-[14px] font-medium text-ink"><span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${a.refused ? "bg-danger text-white" : "bg-ink text-white"}`}>{a.refused ? <Close className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}</span>{a.what}</span>
              <span className="text-[13px] text-ink/60">{a.who}</span>
              <span className={`font-mono text-[12px] ${a.refused ? "text-danger" : "text-ink"}`}>{a.result}</span>
              <span className="md:text-right">{a.tx ? <TxLink hash={a.tx} n={4} /> : <span className="text-[12px] text-ink/60">simulated (eth_call)</span>}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {[[Lock, "Registered key only", "The contract asks the pqcKeyStatus precompile for the owner's ML-DSA-87 key, registered with proof of possession."], [KeyIcon, "Classical keys can't act", "Holding the owner's ECDSA key, even one broken by a quantum computer, is not enough to panic or cancel."], [Shield, "No replays", "Each accepted action consumes the plan's nonce, and finished plans refuse everything."]].map(([I, t, d]) => {
          const Icon = I as typeof Lock;
          return <div key={t as string} className="rounded-2xl border border-edge bg-card p-5"><Icon className="h-5 w-5 text-ink" /><div className="mt-3 text-[15px] font-medium text-ink">{t as string}</div><p className="mt-1 text-[13px] leading-relaxed text-ink/60">{d as string}</p></div>;
        })}
      </div>
    </div>
  );
}

function Txs() {
  return (
    <div className="space-y-10">
      <TwoTone as="h1" a="Every transaction." b="Verify them yourself." className={H} />
      <div className="overflow-hidden rounded-2xl border border-edge bg-card">
        <div className="hidden grid-cols-[0.9fr_1.8fr_0.8fr_1fr] gap-4 border-b border-edge px-5 py-3 text-[12px] text-ink/60 md:grid"><span>Run</span><span>Step</span><span>Chain</span><span className="text-right">Transaction</span></div>
        <ul className="divide-y divide-ink/5">
          {ALL_TXS.map((t, i) => (
            <li key={i} className="grid grid-cols-2 gap-2 px-5 py-3 md:grid-cols-[0.9fr_1.8fr_0.8fr_1fr] md:items-center md:gap-4">
              <span className="text-[12px] font-medium text-ink/60">{t.run}</span>
              <span className="text-[14px] text-ink md:order-none">{t.step}</span>
              <span><ChainPill chain={t.chain} /></span>
              <span className="md:text-right"><TxLink hash={t.hash} chain={t.chain} n={6} /></span>
            </li>
          ))}
        </ul>
      </div>
      <section>
        <TwoTone a="The contracts." b="v1.4, deployed 2 December 2026 after the audit." className="text-[26px] leading-tight md:text-[33px]" />
        <div className="mt-6 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {CONTRACTS.map((c) => (
            <a key={c.address} href={QA(c.address)} target="_blank" rel="noreferrer" className="lift rounded-2xl border border-edge bg-card p-5">
              <div className="flex items-center justify-between"><span className="text-[15px] font-medium text-ink">{c.name}</span><Ext className="h-3.5 w-3.5 text-ink/60" /></div>
              <div className="mt-1 text-[13px] text-ink/60">{c.role}</div>
              <div className="mt-3 font-mono text-[12px] text-ink/70">{short(c.address, 6)}</div>
            </a>
          ))}
          <a href={QX(OWNER.pqRegisterTx)} target="_blank" rel="noreferrer" className="lift rounded-2xl border border-edge bg-card p-5">
            <div className="flex items-center justify-between"><span className="text-[15px] font-medium text-ink">Owner ML-DSA-87 key</span><Ext className="h-3.5 w-3.5 text-ink/60" /></div>
            <div className="mt-1 text-[13px] text-ink/60">Registered with proof of possession</div>
            <div className="mt-3 font-mono text-[12px] text-ink/70">{short(OWNER.evm, 6)}</div>
          </a>
        </div>
      </section>
    </div>
  );
}

function Keepers() {
  return (
    <div className="space-y-10">
      <section className="flex flex-wrap items-end justify-between gap-6">
        <TwoTone as="h1" a="Six keepers, five active." b="One was slashed for leaking." className={H} />
        <PillLink tone="light" href={href("keepers")}>Live keeper registry</PillLink>
      </section>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {KEEPERS.map((k, i) => (
          <a key={k.name} href={QA(k.evm)} target="_blank" rel="noreferrer" className={`lift rounded-2xl border p-5 ${k.status === "slashed" ? "border-danger/40 bg-danger/[0.03]" : "border-edge bg-card"}`}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-full border border-edge bg-ink/[0.04] font-mono text-[12px] text-text">{String(i + 1).padStart(2, "0")}</span><span className="text-[17px] font-medium text-ink">{k.name}</span></span>
              {k.status === "slashed" ? <Pill tone="danger">Slashed</Pill> : <Pill tone="ok">Active</Pill>}
            </div>
            <div className="mt-4 font-mono text-[12px] text-ink/60">{short(k.evm, 6)}</div>
            <div className="mt-1 min-h-[20px] text-[13px] text-ink/60">{k.note}</div>
          </a>
        ))}
      </div>
      <p className="text-[13px] text-ink/60">Each keeper bonds 0.2 QOR on the v1.4 contracts (5 QOR on v1.2) and registers an ML-DSA-87 key and an ML-KEM-1024 key on QoreChain. Any three of a plan's five can release it; none can change where the coins go.</p>
    </div>
  );
}

export function DemoApp({ page }: { page: DemoPage }) {
  useEffect(() => { document.title = `${TITLE[page]} · Casa demo`; }, [page]);
  return (
    <Frame
      groups={GROUPS}
      active={page}
      eyebrow="Casa · judges' demo"
      title={TITLE[page]}
      mainKey={page}
      storageKey="casa-demo-sidebar"
      headerRight={<>
        <span className="hidden sm:inline-flex"><Pill tone="warn">Testnet</Pill></span>
        <a href={href("overview")} className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-[13px] font-medium text-white hover:bg-black">Open the app</a>
      </>}
      banner={
        <div className="flex flex-wrap items-center gap-3 rounded-panel bg-night px-4 py-3 text-[12px] text-white">
          <span className="rounded-full bg-gold px-2.5 py-0.5 text-[11px] font-semibold text-ink">DEMO</span>
          <span className="text-white/70">Real transactions from 2 December 2026 on qorechain-diana and Bitcoin signet: E1 on the v1.2 contracts; E2, E3 and E4 on v1.4 after the audit fixes. Click any hash to verify it.</span>
        </div>
      }
      sidebarCard={
        <div className="mb-2 rounded-xl border border-edge bg-ink/[0.02] p-3.5">
          <div className="flex items-center justify-between"><span className="text-[12px] font-medium text-text">Live tests</span><span className="text-[11px] font-semibold text-brass">4 / 4 PASS</span></div>
          <div className="mt-1 font-mono text-[11px] leading-relaxed text-ink/60">qorechain-diana · 9800<br />bitcoin signet</div>
        </div>
      }
      sidebarLinks={[{ label: "Open the app", href: href("overview"), icon: Grid }, { label: "Back to site", href: "#/" }]}
    >
      {page === "overview" && <Overview />}
      {page === "escape" && <Escape />}
      {page === "coalmine" && <Coalmine />}
      {page === "leak" && <Leak />}
      {page === "forgery" && <Forgery />}
      {page === "txs" && <Txs />}
      {page === "keepers" && <Keepers />}
    </Frame>
  );
}

