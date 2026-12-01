import { useEffect, useState } from "react";

// Hash routes. "#/" (or any hash outside #/app) is the landing page; "#/app/<page>/<id>" is the app.
export type Page = "overview" | "exposure" | "plans" | "live" | "keepers" | "coalmine" | "settings";
export type Route = { kind: "landing"; anchor?: string } | { kind: "app"; page: Page; id?: string };

const PAGES: Page[] = ["overview", "exposure", "plans", "live", "keepers", "coalmine", "settings"];
const LEGACY: Record<string, Page> = { exposure: "exposure", plan: "plans", live: "live" };

export function parse(hash: string): Route {
  const h = hash.replace(/^#/, "");
  if (LEGACY[h]) return { kind: "app", page: LEGACY[h] };
  if (!h.startsWith("/app")) return { kind: "landing", anchor: h.replace(/^\//, "") || undefined };
  const [, , page, id] = h.split("/");
  return { kind: "app", page: PAGES.includes(page as Page) ? (page as Page) : "overview", id: id || undefined };
}

export const href = (page: Page, id?: string) => `#/app/${page}${id ? `/${id}` : ""}`;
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
