import { Landing } from "./landing/Landing";
import { AppRoot } from "./app/AppShell";
import { DemoApp } from "./demo/DemoApp";
import { useRoute } from "./router";

/** "#/" is the public landing page; "#/app/..." is the app; "#/demo/..." is the judges' demo. */
export function App() {
  const r = useRoute();
  if (r.kind === "landing") return <Landing anchor={r.anchor} />;
  if (r.kind === "demo") return <DemoApp page={r.page} />;
  return <AppRoot page={r.page} id={r.id} />;
}
