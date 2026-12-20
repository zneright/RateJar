// Judge Playground drawer. Phase 4 ships the simulated oracle controls that
// already exist on the server; Phase 5 adds the six one-click proof cards.
// Everything here is a simulation trigger and is labeled as one.

import { X } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../lib/api";
import { formatRate } from "../lib/format";
import { useApp } from "../lib/store";
import { Button, Pill, SimulatedBadge } from "./ui";

export function JudgeDrawer() {
  const { judgeOpen, setJudgeOpen, fx, config, notify, refresh } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  if (!judgeOpen) return null;

  const setMode = async (mode: "spike" | "stale" | "restore") => {
    setBusy(mode);
    try {
      await api.demoFx(mode);
      notify({
        tone: mode === "restore" ? "verified" : "pending",
        title: mode === "spike" ? "Simulated ₱95.00 spike signed by both relays" : mode === "stale" ? "Relays paused (simulated stale feed)" : "Live relay quotes restored",
      });
      await refresh(true);
    } catch (error) {
      notify({ tone: "blocked", title: "Demo control failed", detail: errorText(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50" onMouseDown={() => setJudgeOpen(false)}>
      <aside
        role="dialog"
        aria-label="Judge Playground"
        className="absolute inset-y-0 right-0 flex w-full max-w-[440px] flex-col border-l border-line bg-card"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div>
            <h2 className="text-sm font-semibold">Judge Playground</h2>
            <p className="mt-1 text-[13px] text-fg-2">Testnet verification suite — simulated triggers are labeled.</p>
          </div>
          <button type="button" onClick={() => setJudgeOpen(false)} aria-label="Close" className="rounded-md p-1 text-fg-3 hover:bg-elevated hover:text-fg">
            <X className="size-4" />
          </button>
        </header>
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          <section className="rounded-lg border border-line p-5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-medium">Oracle feed controls</h3>
              <SimulatedBadge />
            </div>
            <p className="mt-2 text-[13px] text-fg-2">
              Make both signed relays publish a ₱95.00 glitch, or stop publishing so the feed goes stale. The on-chain guard
              should then refuse to settle any order.
            </p>
            <div className="mt-3 flex items-center gap-2 text-[13px] text-fg-3">
              Feed mode
              <Pill tone={fx?.demoMode === "live" ? "verified" : "pending"} dot>
                {fx?.demoMode ?? "—"}
              </Pill>
              {fx?.offChainMedian && <span className="num text-fg-2">₱{formatRate(fx.offChainMedian.rate)}</span>}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" busy={busy === "spike"} disabled={!config?.demoControls || busy !== null} onClick={() => setMode("spike")}>
                Simulate ₱95 spike
              </Button>
              <Button size="sm" busy={busy === "stale"} disabled={!config?.demoControls || busy !== null} onClick={() => setMode("stale")}>
                Simulate stale feed
              </Button>
              <Button size="sm" variant="primary" busy={busy === "restore"} disabled={!config?.demoControls || busy !== null} onClick={() => setMode("restore")}>
                Restore live
              </Button>
            </div>
          </section>
          <p className="text-[13px] text-fg-3">
            The full six-proof verification suite (target hit, spike blocked, deadline fallback, spending cap, receipt tamper,
            one-time override) is added in the next build phase.
          </p>
        </div>
      </aside>
    </div>
  );
}
