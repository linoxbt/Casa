// Focus management shared by the confirm dialog, the app drawer and the landing menu.
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const focusables = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest("[inert]") && el.getClientRects().length > 0);

/** True while a modal dialog is open (keyboard shortcuts stay quiet then). */
export const modalOpen = () => !!document.querySelector('[role="dialog"][aria-modal="true"]');

/**
 * While `active`: move focus into `ref` (to `initial` if given), keep Tab and Shift+Tab inside it,
 * call `onEscape` on Escape, and give focus back to where it was when it ends.
 */
export function useFocusTrap(ref: RefObject<HTMLElement>, active: boolean, opts: { onEscape?: () => void; initial?: RefObject<HTMLElement> } = {}) {
  const onEscape = useRef(opts.onEscape);
  onEscape.current = opts.onEscape;
  const initial = opts.initial;
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    const prev = document.activeElement as HTMLElement | null;
    (initial?.current ?? focusables(root)[0] ?? root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onEscape.current) { e.preventDefault(); onEscape.current(); return; }
      if (e.key !== "Tab") return;
      const els = focusables(root);
      if (els.length === 0) { e.preventDefault(); root.focus(); return; }
      const first = els[0], last = els[els.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || !root.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !root.contains(at))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (prev && document.contains(prev)) prev.focus();
    };
  }, [active, ref, initial]);
}

/** Sets or removes the `inert` attribute (React 18 has no `inert` prop). */
export function useInert(ref: RefObject<HTMLElement>, inert: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (inert) el.setAttribute("inert", ""); else el.removeAttribute("inert");
  }, [ref, inert]);
}
