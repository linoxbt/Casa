// Small original line icons (stroke 1.5, currentColor).
const S = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
export const KeyIcon = ({ className = "h-5 w-6" }: { className?: string }) => (
  <svg viewBox="0 0 28 20" className={className} aria-hidden {...S}><circle cx="7" cy="10" r="5" /><path d="M12 10h14M21 10v4M25 10v3" /></svg>
);
export const HexIcon = ({ className = "h-5 w-5" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden {...S}><path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z" /></svg>
);
export const Arrow = ({ className = "h-3.5 w-3.5" }: { className?: string }) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden {...S}><path d="M3 8h10M9 4l4 4-4 4" /></svg>
);
export const Shield = ({ className = "h-4 w-4" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden {...S}><path d="M12 3 5 6v6c0 4.2 3 7.6 7 9 4-1.4 7-4.8 7-9V6z" /><path d="m9 12 2 2 4-4" /></svg>
);

/** The Casa mark: a house in one stroke, open on the right (a "C"), the coin in its doorway. */
export const CasaMark = ({ className = "h-7 w-7" }: { className?: string }) => (
  <svg viewBox="0 0 64 64" className={className} aria-hidden>
    <path d="M49.5 22.6 L34.5 10 L14.5 26.8 V53 H49.5" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="46.5" cy="38.5" r="6" fill="#D1EE58" />
  </svg>
);
