import { useState, type ReactNode } from "react";
import { EXPLORER, MEMPOOL, short } from "../api";

export function Card({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      <span className="br-tr" />
      <span className="br-bl" />
      {(title || right) && (
        <header className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-xs uppercase tracking-widest text-muted">{title}</h2>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

const TONES = {
  accent: "border-accent text-accent", ok: "border-ok text-ok", warn: "border-warn text-warn",
  danger: "border-danger text-danger", muted: "border-line text-muted",
} as const;
export type Tone = keyof typeof TONES;

/** Every chip has a text label: never colour alone (F.4). */
export function Chip({ tone = "muted", children, pulse = false, title }: { tone?: Tone; children: ReactNode; pulse?: boolean; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[11px] uppercase tracking-wider ${TONES[tone]} ${pulse ? "pulse" : ""}`}>
      {children}
    </span>
  );
}

/** SSE status → chip (F.4): pending muted+pulse, verified ok, actionable warn, informational muted. */
export function StatusChip({ status }: { status: "pending" | "verified" | "actionable" | "informational" }) {
  const map = { pending: ["muted", true], verified: ["ok", false], actionable: ["warn", false], informational: ["muted", false] } as const;
  const [tone, pulse] = map[status];
  return <Chip tone={tone} pulse={pulse}>{status}</Chip>;
}

export const DemoChip = () => <Chip tone="warn" title="value produced by a demo script">demo</Chip>;

/** Every chain value links to its source (F.4). */
export function ChainLink({ value, kind, chain = "qore", n = 6 }: { value: string; kind: "tx" | "address"; chain?: "qore" | "btc"; n?: number }) {
  const href = chain === "btc" ? `${MEMPOOL}/${kind}/${value}` : `${EXPLORER}/${kind}/${value}`;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-accent underline decoration-line underline-offset-2 hover:decoration-accent">
      {short(value, n)}
    </a>
  );
}

export function Copy({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="text-muted hover:text-text"
      aria-label={`copy ${value}`}
      onClick={() => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); })}
    >
      {done ? "copied" : "copy"}
    </button>
  );
}

export function Button({ children, tone = "accent", ...p }: { tone?: Tone } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const t = { accent: "border-accent text-accent hover:bg-accent/10", danger: "border-danger text-danger hover:bg-danger/10", warn: "border-warn text-warn hover:bg-warn/10", ok: "border-ok text-ok hover:bg-ok/10", muted: "border-line text-muted hover:text-text" }[tone];
  return (
    <button type="button" {...p} className={`border px-3 py-1.5 text-xs uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-40 ${t} ${p.className ?? ""}`}>
      {children}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="uppercase tracking-wider text-muted">{label}</span>
      {children}
      {hint && <span className="font-sans text-[11px] text-muted">{hint}</span>}
    </label>
  );
}

export const inputCls = "border border-line bg-surface2 px-2 py-1.5 text-sm text-text placeholder:text-muted";

export function ConfirmDialog(p: { title: string; body: ReactNode; confirmLabel: string; tone?: Tone; onConfirm: () => void; onCancel: () => void; busy?: boolean }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={p.title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <Card title={p.title} className="w-full max-w-2xl">
        <div className="space-y-3 text-sm">{p.body}</div>
        <div className="mt-4 flex justify-end gap-2">
          <Button tone="muted" onClick={p.onCancel} disabled={p.busy}>Back</Button>
          <Button tone={p.tone ?? "danger"} onClick={p.onConfirm} disabled={p.busy}>{p.busy ? "signing…" : p.confirmLabel}</Button>
        </div>
      </Card>
    </div>
  );
}

export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as { code?: string; message?: string };
  return <p role="alert" className="mt-2 text-xs text-danger">{e.code ? `${e.code}: ` : ""}{e.message ?? String(error)}</p>;
}
