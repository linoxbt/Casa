import { Landing } from "./landing/Landing";
import { AppRoot } from "./app/AppShell";
import { useRoute } from "./router";

/** "#/" is the public landing page; "#/app/..." is the app behind the sidebar. */
export function App() {
  const r = useRoute();
  return r.kind === "landing" ? <Landing anchor={r.anchor} /> : <AppRoot page={r.page} id={r.id} />;
}
