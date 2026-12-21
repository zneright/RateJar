import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { Shell } from "./components/Shell";
import { Loader, SplashScreen } from "./components/SplashScreen";
import { ROUTES, usePath } from "./lib/router";
import { AppProvider, useApp } from "./lib/store";
import { AppGate, JoinPage, Onboarding } from "./views/Welcome";

// Each view loads on demand: the landing and merchant pages stay small on
// phones, and the chart library only loads with Overview.
const Landing = lazy(() => import("./views/Landing").then((m) => ({ default: m.Landing })));
const Overview = lazy(() => import("./views/Overview").then((m) => ({ default: m.Overview })));
const Jars = lazy(() => import("./views/Jars").then((m) => ({ default: m.Jars })));
const Receipts = lazy(() => import("./views/Receipts").then((m) => ({ default: m.Receipts })));
const Overrides = lazy(() => import("./views/Overrides").then((m) => ({ default: m.Overrides })));
const MerchantUpload = lazy(() => import("./views/MerchantUpload").then((m) => ({ default: m.MerchantUpload })));

function FullPageLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Loader />
    </div>
  );
}

function App() {
  const path = usePath();
  const upload = path.match(/^\/upload\/([A-Za-z0-9_-]+)$/);
  if (upload) {
    return (
      <Suspense fallback={<FullPageLoader />}>
        <MerchantUpload token={upload[1]!} />
      </Suspense>
    );
  }

  return (
    <AppProvider>
      <Routes path={path} />
    </AppProvider>
  );
}

const PAGES: Record<string, typeof Overview> = {
  [ROUTES.overview]: Overview,
  [ROUTES.jars]: Jars,
  [ROUTES.receipts]: Receipts,
  [ROUTES.overrides]: Overrides,
};

function Routes({ path }: { path: string }) {
  const { mode, households, meLoaded } = useApp();
  const join = path.match(/^\/join\/([A-Za-z0-9_-]+)$/);
  if (join) return <JoinPage token={join[1]!} />;

  const Page = PAGES[path];
  if (!Page) {
    return (
      <Suspense fallback={<FullPageLoader />}>
        <Landing />
      </Suspense>
    );
  }

  if (mode === "landing") return <AppGate />;
  if (mode === "household" && !meLoaded) return <FullPageLoader />;
  if (mode === "household" && households.length === 0) return <Onboarding />;

  return (
    <Shell>
      <Suspense fallback={<Loader label="Loading page…" />}>
        <Page />
      </Suspense>
    </Shell>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SplashScreen />
    <App />
  </StrictMode>,
);
