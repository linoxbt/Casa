import { lazy, Suspense } from "react";
import { useRoute } from "./router";
import { Spinner } from "./components/ui";

// Route-level code splitting: the landing page, the app and the judges' demo load separately.
const Landing = lazy(() => import("./landing/Landing").then((m) => ({ default: m.Landing })));
const AppRoot = lazy(() => import("./app/AppShell").then((m) => ({ default: m.AppRoot })));
const DemoApp = lazy(() => import("./demo/DemoApp").then((m) => ({ default: m.DemoApp })));

const Loading = ({ label = "Loading…" }: { label?: string }) => (
  <div role="status" className="flex min-h-screen items-center justify-center gap-3 text-[14px] text-muted">
    <Spinner className="h-5 w-5 text-brass" />{label}
  </div>
);

/** "#/" is the public landing page; "#/app/..." is the app; "#/demo/..." is the judges' demo. */
export function App() {
  const r = useRoute();
  return (
    <Suspense fallback={<Loading />}>
      {r.kind === "landing" ? <Landing anchor={r.anchor} />
        : r.kind === "demo" ? <DemoApp page={r.page} />
        : <AppRoot page={r.page} id={r.id} query={r.query} />}
    </Suspense>
  );
}
