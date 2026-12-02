import { useState, type ReactNode } from "react";
import { EXPLORER, MEMPOOL, short } from "../api";
import { Arrow } from "./icons";

/** Rounded card with a hairline border; `glow` adds the brass light in the top-right corner. */
export function Card({ title, right, children, className = "", glow = false }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; glow?: boolean }) {
  return (
    <section className={`rounded-card border border-edge bg-card p-5 md:p-6 ${glow ? "card-glow" : ""} ${className}`}>
      {(title || right) && (
        <header className="mb-4 flex items-start justify-between gap-3">
          <h3 className="text-[16px] font-medium text-text">{title}</h3>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

/** Inner panel (the template's address box). */
export const Panel = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-panel border border-edge bg-panel px-4 py-3 ${className}`}>{children}</div>
);

const TONES = {
  ok: "border-seam text-brass", warn: "border-warn/40 text-warn",
  danger: "border-danger/50 text-danger", muted: "border-edge text-muted", accent: "border-seam text-brass",
} as const;
export type Tone = keyof typeof TONES;

/** Status pill. Always a text label, never colour alone. */
export function Pill({ tone = "muted", children, pulse = false, title }: { tone?: Tone; children: ReactNode; pulse?: boolean; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border bg-chip/60 px-2.5 py-1 text-[11px] ${TONES[tone]} ${pulse ? "breathe" : ""}`}>
      {children}
    </span>
  );
}
export const Chip = Pill;

/** SSE status → pill: pending (muted, breathing), verified (brass), actionable (amber), informational (muted). */
export function StatusChip({ status }: { status: "pending" | "verified" | "actionable" | "informational" }) {
  const map = { pending: ["muted", true, "Pending"], verified: ["ok", false, "Verified"], actionable: ["warn", false, "Action needed"], informational: ["muted", false, "Info"] } as const;
  const [tone, pulse, label] = map[status];
  return <Pill tone={tone} pulse={pulse}>{label}</Pill>;
}

export const DemoChip = () => <Pill tone="warn" title="value produced by a demo script">Demo</Pill>;

/** Every chain value links to its explorer. */
export function ChainLink({ value, kind, chain = "qore", n = 6 }: { value: string; kind: "tx" | "address"; chain?: "qore" | "btc"; n?: number }) {
  const href = chain === "btc" ? `${MEMPOOL}/${kind}/${value}` : `${EXPLORER}/${kind}/${value}`;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-text/90 underline decoration-ink/15 underline-offset-4 hover:decoration-brass">
      {short(value, n)}
    </a>
  );
}

export function Copy({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="text-[11px] text-dim hover:text-text" aria-label={`copy ${value}`}
      onClick={() => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); })}>
      {done ? "copied" : "copy"}
    </button>
  );
}

/** Pill button. `primary` is Merito's black pill; with `arrow` it carries the round brass chip. */
export function Button({ children, tone = "plain", arrow = false, ...p }: { tone?: "primary" | "plain" | "danger" | "warn" | "ghost"; arrow?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const t = {
    primary: "border-ink bg-ink text-white hover:bg-black",
    plain: "border-edge bg-white text-text hover:border-ink/25",
    danger: "border-danger/50 bg-danger/5 text-danger hover:bg-danger/10",
    warn: "border-warn/40 bg-warn/5 text-warn hover:bg-warn/10",
    ghost: "border-transparent text-muted hover:text-text",
  }[tone];
  return (
    <button type="button" {...p} className={`inline-flex items-center gap-2.5 rounded-full border text-[14px] font-medium transition disabled:cursor-not-allowed disabled:opacity-35 ${arrow ? "py-1 pl-4 pr-1" : "px-4 py-2"} ${t} ${p.className ?? ""}`}>
      {children}
      {arrow && <span className={`flex h-7 w-7 items-center justify-center rounded-full ${tone === "primary" ? "bg-gold text-ink" : "bg-ink/[0.07]"}`}><Arrow /></span>}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-[12px]">
      <span className="text-muted">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-dim">{hint}</span>}
    </label>
  );
}

export const inputCls = "rounded-full border border-edge bg-white px-4 py-2.5 font-mono text-[12px] text-text placeholder:text-dim focus:border-ink/40";

/** Numbered step list, like the template's "01 Amount / 02 Address / 03 Send". */
export function Steps({ items }: { items: [string, string][] }) {
  return (
    <ol className="space-y-3">
      {items.map(([t, d], i) => (
        <li key={t} className="grid grid-cols-[2.25rem_1fr] gap-x-2">
          <span className="pt-0.5 font-mono text-[11px] text-dim">{String(i + 1).padStart(2, "0")}</span>
          <span><span className="block text-[14px] text-text">{t}</span><span className="text-[13px] text-muted">{d}</span></span>
        </li>
      ))}
    </ol>
  );
}

/** Large display heading: Funnel Display 500, tight tracking; greyed second line by convention. */
export const Display = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <h1 className={`font-display text-[35px] font-medium leading-[1.06] tracking-[-0.03em] text-ink md:text-[48px] ${className}`}>{children}</h1>
);

/** Section heading (Held: Manrope Light 32px, −0.03em). */
export const H2 = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <h2 className={`font-display text-[26px] font-medium leading-[1.1] tracking-[-0.03em] text-ink md:text-[31px] ${className}`}>{children}</h2>
);
export const Sub = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <p className={`mt-4 text-[16px] leading-relaxed text-ink/65 ${className}`}>{children}</p>
);

/** Inline key-value pairs: "Device This device · Backup Encrypted". */
export const KV = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="flex flex-wrap gap-x-8 gap-y-2">
    {items.map(([k, v]) => <div key={k} className="flex items-baseline gap-2"><dt className="text-[13px] font-medium text-text">{k}</dt><dd className="font-mono text-[12px] text-ink/50">{v}</dd></div>)}
  </dl>
);

export function ConfirmDialog(p: { title: string; body: ReactNode; confirmLabel: string; tone?: "danger" | "primary" | "warn"; onConfirm: () => void; onCancel: () => void; busy?: boolean }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={p.title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <Card title={p.title} className="w-full max-w-2xl" glow>
        <div className="space-y-3 text-[13px] text-muted">{p.body}</div>
        <div className="mt-6 flex justify-end gap-2">
          <Button tone="ghost" onClick={p.onCancel} disabled={p.busy}>Back</Button>
          <Button tone={p.tone ?? "danger"} onClick={p.onConfirm} disabled={p.busy} arrow>{p.busy ? "Signing…" : p.confirmLabel}</Button>
        </div>
      </Card>
    </div>
  );
}

export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as { code?: string; message?: string };
  return <p role="alert" className="mt-3 text-[12px] text-danger">{e.code ? `${e.code}: ` : ""}{e.message ?? String(error)}</p>;
}
