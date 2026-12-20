import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { Shell } from "./components/Shell";
import { Skeleton } from "./components/ui";
import { usePath } from "./lib/router";
import { AppProvider } from "./lib/store";

// Each view loads on demand: the merchant page stays small on phones, and the
// chart library only loads with Overview.
const Overview = lazy(() => import("./views/Overview").then((m) => ({ default: m.Overview })));
const Jars = lazy(() => import("./views/Jars").then((m) => ({ default: m.Jars })));
const Receipts = lazy(() => import("./views/Receipts").then((m) => ({ default: m.Receipts })));
const Overrides = lazy(() => import("./views/Overrides").then((m) => ({ default: m.Overrides })));
const MerchantUpload = lazy(() => import("./views/MerchantUpload").then((m) => ({ default: m.MerchantUpload })));

function PageFallback() {
  return (
    <div className="space-y-5">
      <Skeleton className="h-8 w-48" />
      <div className="grid gap-5 md:grid-cols-3">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-32" />)}
      </div>
    </div>
  );
}

function App() {
  const path = usePath();
  const upload = path.match(/^\/upload\/([A-Za-z0-9_-]+)$/);
  if (upload) {
    return (
      <Suspense fallback={null}>
        <MerchantUpload token={upload[1]!} />
      </Suspense>
    );
  }

  const page = path === "/jars" ? <Jars /> : path === "/receipts" ? <Receipts /> : path === "/overrides" ? <Overrides /> : <Overview />;
  return (
    <AppProvider>
      <Shell>
        <Suspense fallback={<PageFallback />}>{page}</Suspense>
      </Shell>
    </AppProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
