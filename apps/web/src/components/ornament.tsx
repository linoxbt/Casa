// Merito-style ornaments, drawn in our own code: a banknote guilloché ring, ruler ticks and the
// pill button with a round arrow chip.
import { useMemo, type ReactNode } from "react";
import { Arrow } from "./icons";

/** Woven rosette bands, like the engraving on a banknote. Pure SVG, computed once. */
export function Guilloche({ size = 520, color = "#C9A46A", className = "", children }: { size?: number; color?: string; className?: string; children?: ReactNode }) {
  const paths = useMemo(() => {
    const c = 260, out: { d: string; w: number; o: number }[] = [];
    const band = (R: number, a: number, k: number, strands: number, w: number, o: number) => {
      for (let j = 0; j < strands; j++) {
        const ph = (2 * Math.PI * j) / strands;
        let d = "";
        for (let i = 0; i <= 900; i++) {
          const t = (2 * Math.PI * i) / 900;
          const r = R + a * Math.sin(k * t + ph) * Math.cos(3 * t + ph / 2) * 0.55 + a * 0.45 * Math.sin(k * t - ph);
          d += `${i ? "L" : "M"}${(c + r * Math.cos(t)).toFixed(1)} ${(c + r * Math.sin(t)).toFixed(1)}`;
        }
        out.push({ d: d + "Z", w, o });
      }
    };
    band(212, 26, 30, 10, 0.9, 0.9);
    band(160, 20, 22, 8, 0.8, 0.75);
    return out;
  }, []);
  const ticks = useMemo(() => Array.from({ length: 180 }, (_, i) => {
    const t = (2 * Math.PI * i) / 180, r1 = 250, r2 = i % 5 === 0 ? 242 : 246;
    return `M${(260 + r1 * Math.cos(t)).toFixed(1)} ${(260 + r1 * Math.sin(t)).toFixed(1)}L${(260 + r2 * Math.cos(t)).toFixed(1)} ${(260 + r2 * Math.sin(t)).toFixed(1)}`;
  }).join(""), []);
  return (
    <div className={`relative overflow-hidden rounded-full ${className}`} style={{ width: size, height: size }}>
      <svg viewBox="0 0 520 520" className="spin-slow absolute inset-0 h-full w-full" aria-hidden>
        <path d={ticks} stroke={color} strokeWidth="1" opacity=".7" fill="none" />
        <circle cx="260" cy="260" r="186" stroke={color} strokeWidth=".8" fill="none" opacity=".6" />
        <circle cx="260" cy="260" r="134" stroke={color} strokeWidth=".8" fill="none" opacity=".6" />
        {paths.map((p, i) => <path key={i} d={p.d} stroke={color} strokeWidth={p.w} opacity={p.o} fill="none" />)}
      </svg>
      {children && <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>}
    </div>
  );
}

/** A ruler: small ticks with a taller one every fifth. */
export const Ruler = ({ n = 120, className = "" }: { n?: number; className?: string }) => (
  <div className={`flex items-end justify-between ${className}`} aria-hidden>
    {Array.from({ length: n }, (_, i) => <span key={i} className={`w-px ${i % 10 === 0 ? "h-3.5" : "h-2"} bg-current opacity-40`} />)}
  </div>
);

/** Merito's pill: label, then a round chip with an arrow. */
export function PillLink({ href, children, tone = "dark", onClick, className = "" }: { href?: string; children: ReactNode; tone?: "dark" | "light" | "ghost"; onClick?: () => void; className?: string }) {
  const t = {
    dark: ["bg-ink text-white hover:bg-black", "bg-gold text-ink"],
    light: ["bg-white text-ink border border-ink/10 hover:border-ink/25", "bg-ink/[0.07] text-ink"],
    ghost: ["border border-white/20 text-white hover:border-white/40", "bg-white/10 text-white"],
  }[tone];
  const inner = <><span className="pl-1">{children}</span><span className={`flex h-8 w-8 items-center justify-center rounded-full ${t[1]}`}><Arrow className="h-3.5 w-3.5" /></span></>;
  const cls = `inline-flex items-center gap-3 rounded-full py-1.5 pl-4 pr-1.5 text-[15px] font-medium transition ${t[0]} ${className}`;
  return href ? <a href={href} onClick={onClick} className={cls}>{inner}</a> : <button type="button" onClick={onClick} className={cls}>{inner}</button>;
}

/** Two-tone heading: the first line in ink, the rest greyed (Merito's signature). */
export const TwoTone = ({ a, b, className = "", dark = false, as: Tag = "h2" }: { a: ReactNode; b?: ReactNode; className?: string; dark?: boolean; as?: "h1" | "h2" }) => (
  <Tag className={`font-display font-medium tracking-[-0.03em] ${dark ? "text-white" : "text-ink"} ${className}`}>
    {a}{b && <><br /><span className={dark ? "text-white/40" : "text-ink/45"}>{b}</span></>}
  </Tag>
);
