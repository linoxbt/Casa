// Original line icons (stroke 1.5, currentColor) and the Casa mark.
import type { ReactNode } from "react";
const S = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const I = ({ className = "h-5 w-5", children, vb = "0 0 24 24" }: { className?: string; children: ReactNode; vb?: string }) => (
  <svg viewBox={vb} className={className} aria-hidden {...S}>{children}</svg>
);
type P = { className?: string };

export const KeyIcon = ({ className = "h-5 w-6" }: P) => <I vb="0 0 28 20" className={className}><circle cx="7" cy="10" r="5" /><path d="M12 10h14M21 10v4M25 10v3" /></I>;
export const HexIcon = (p: P) => <I {...p}><path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z" /></I>;
export const Arrow = ({ className = "h-3.5 w-3.5" }: P) => <I vb="0 0 16 16" className={className}><path d="M3 8h10M9 4l4 4-4 4" /></I>;
export const Shield = ({ className = "h-4 w-4" }: P) => <I className={className}><path d="M12 3 5 6v6c0 4.2 3 7.6 7 9 4-1.4 7-4.8 7-9V6z" /><path d="m9 12 2 2 4-4" /></I>;
export const Lock = (p: P) => <I {...p}><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></I>;
export const Menu = (p: P) => <I {...p}><path d="M4 7h16M4 12h16M4 17h10" /></I>;
export const Close = (p: P) => <I {...p}><path d="M6 6l12 12M18 6 6 18" /></I>;
export const Grid = (p: P) => <I {...p}><rect x="4" y="4" width="7" height="7" rx="1.8" /><rect x="13" y="4" width="7" height="7" rx="1.8" /><rect x="4" y="13" width="7" height="7" rx="1.8" /><rect x="13" y="13" width="7" height="7" rx="1.8" /></I>;
export const Scan = (p: P) => <I {...p}><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><circle cx="12" cy="12" r="3.2" /></I>;
export const Doc = (p: P) => <I {...p}><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5z" /><path d="M14 3.5V8h4M9.5 12.5h5M9.5 16h5" /></I>;
export const Pulse = (p: P) => <I {...p}><path d="M3 12h4l2.5-6 5 12 2.5-6H21" /></I>;
export const People = (p: P) => <I {...p}><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8" /><circle cx="16.5" cy="9.5" r="2.4" /><path d="M16 14.3c2.2.1 3.9 1.6 4.5 4.2" /></I>;
export const Canary = (p: P) => <I {...p}><path d="M15.5 6.5a3 3 0 1 0-5.3 2c-3.2 1-5.2 3.8-5.2 7.5h9a5 5 0 0 0 5-5c0-1.2-.4-2.3-1.1-3.1L20.5 7z" /><path d="M8 16l-2 4M12 16v4" /><circle cx="13.6" cy="6.6" r=".6" fill="currentColor" /></I>;
export const Gear = (p: P) => <I {...p}><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></I>;
export const Phone = (p: P) => <I {...p}><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></I>;
export const Node = (p: P) => <I {...p}><circle cx="12" cy="5.5" r="2" /><circle cx="5.5" cy="17.5" r="2" /><circle cx="18.5" cy="17.5" r="2" /><path d="M11 7.3 6.6 15.7M13 7.3l4.4 8.4M7.5 17.5h9" /></I>;
export const Plus = (p: P) => <I {...p}><path d="M12 5v14M5 12h14" /></I>;
export const Chevron = (p: P) => <I {...p}><path d="m9 6 6 6-6 6" /></I>;
export const Play = (p: P) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M10 8.5v7l5.5-3.5z" fill="currentColor" stroke="none" /></I>;
export const Ext = (p: P) => <I {...p}><path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" /></I>;
export const Check = (p: P) => <I {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></I>;
export const Exit = (p: P) => <I {...p}><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h10" /></I>;

/**
 * The Casa mark: a round arch of five voussoirs (the five keepers) on two jambs. The brass keystone
 * is the threshold that makes it stand; the opening is the way out. Geometry: brand/README.md.
 */
const STONES: [string, boolean][] = [
  ["M20 56.5L8 56.5L8 30.5A24 24 0 0 1 11.957 17.298L21.686 24.366A12 12 0 0 0 20 30.5Z", false],
  ["M13.251 15.518A24 24 0 0 1 23.545 8.039L27.261 19.475A12 12 0 0 0 22.979 22.586Z", false],
  ["M24.648 4.313A27.2 27.2 0 0 1 39.352 4.313L34.15 20.325A10.4 10.4 0 0 0 29.85 20.325Z", true],
  ["M40.455 8.039A24 24 0 0 1 50.749 15.518L41.021 22.586A12 12 0 0 0 36.739 19.475Z", false],
  ["M52.043 17.298A24 24 0 0 1 56 30.5L56 56.5L44 56.5L44 30.5A12 12 0 0 0 42.314 24.366Z", false],
];
export const CasaMark = ({ className = "h-7 w-7", keyColor = "#A47E3B" }: P & { keyColor?: string }) => (
  <svg viewBox="4 0 56 60" className={className} aria-hidden>
    {STONES.map(([d, k], i) => <path key={i} d={d} fill={k ? keyColor : "currentColor"} />)}
  </svg>
);
/** Mark + wordmark ("casa", Manrope SemiBold). */
export const CasaLogo = ({ className = "", size = "h-7" }: P & { size?: string }) => (
  <span className={`inline-flex items-center gap-2 text-text ${className}`}>
    <CasaMark className={`${size} w-auto`} />
    <span className="font-brand text-[20px] font-semibold leading-none tracking-[-0.05em]">casa</span>
  </span>
);
