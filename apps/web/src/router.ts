import { useEffect, useState } from "react";

// Hash routes. "#/" (or any hash outside #/app and #/demo) is the landing page; "#/app/<page>/<id>" is the
// app; "#/demo/<page>" is the judges' demo (real testnet runs, no keys, no token).
export type Page = "overview" | "exposure" | "plans" | "live" | "keepers" | "coalmine" | "settings";
export type DemoPage = "overview" | "escape" | "coalmine" | "leak" | "forgery" | "txs" | "keepers";
export type Route = { kind: "landing"; anchor?: string } | { kind: "app"; page: Page; id?: string; query: URLSearchParams } | { kind: "demo"; page: DemoPage };
const DEMO: DemoPage[] = ["overview", "escape", "coalmine", "leak", "forgery", "txs", "keepers"];

const PAGES: Page[] = ["overview", "exposure", "plans", "live", "keepers", "coalmine", "settings"];
const LEGACY: Record<string, Page> = { exposure: "exposure", plan: "plans", live: "live" };

export function parse(hash: string): Route {
  // An app hash may carry a query: "#/app/plans/new?trigger=panic&k=3".
  const [h, q = ""] = hash.replace(/^#/, "").split("?", 2);
  const query = new URLSearchParams(q);
  if (LEGACY[h]) return { kind: "app", page: LEGACY[h], query };
  if (h.startsWith("/demo")) { const pg = h.split("/")[2] as DemoPage; return { kind: "demo", page: DEMO.includes(pg) ? pg : "overview" }; }
  if (!h.startsWith("/app")) return { kind: "landing", anchor: h.replace(/^\//, "") || undefined };
  const [, , page, id] = h.split("/");
  return { kind: "app", page: PAGES.includes(page as Page) ? (page as Page) : "overview", id: id || undefined, query };
}

export const href = (page: Page, id?: string, query?: Record<string, string>) =>
  `#/app/${page}${id ? `/${id}` : ""}${query ? `?${new URLSearchParams(query)}` : ""}`;
export const demoHref = (page: DemoPage) => `#/demo/${page}`;
export const go = (page: Page, id?: string) => { location.hash = href(page, id); };

export function useRoute(): Route {
  const [r, setR] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => { setR(parse(location.hash)); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return r;
}
