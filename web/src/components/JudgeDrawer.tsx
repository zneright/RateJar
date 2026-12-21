// Judge Playground: "Testnet Verification Suite — Simulated Triggers Labeled".
// Six one-click proofs that run real Stellar Testnet transactions and show
// each step's Stellar Expert link or decoded contract error.

import { CheckCircle2, CircleDashed, ExternalLink, FlaskConical, Info, Loader2, OctagonX, Play, ShieldX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText } from "../lib/api";
import { formatRate } from "../lib/format";
import {
  OVERRIDE_PHP,
  proofDeadline,
  proofOverCap,
  proofOverride,
  proofSpikeBlocked,
  proofTamper,
  proofTargetHit,
  restoreTamper,
  TARGET_RATE,
  type ProofContext,
  type ProofResult,
  type ProofStep,
} from "../lib/proofs";
import { useApp } from "../lib/store";
import { Button, Pill, SimulatedBadge } from "./ui";

type RunState = "idle" | "running" | "passed" | "failed";

interface ProofDef {
  id: number;
  title: string;
  what: string;
  expect: string;
  simulated: string;
}

const PROOFS: ProofDef[] = [
  {
    id: 1,
    title: `Target rate hit (₱${TARGET_RATE}) → auto-split`,
    what: "Locks 1 USDC, makes the price reach the target, and lets anyone trigger it.",
    expect: "Order settles, money lands in each W… jar, Travel-Rule hash is stored.",
    simulated: `Relays sign ₱${TARGET_RATE} on purpose`,
  },
  {
    id: 2,
    title: "Glitch spike (₱95.00) → blocked",
    what: "Both price relays report a crazy ₱95 rate, then we try to settle an order.",
    expect: "The oracle guard refuses (fails closed). The test order is refunded.",
    simulated: "₱95 glitch quotes",
  },
  {
    id: 3,
    title: "Deadline fallback",
    what: "Locks 1 USDC with a target that won't come and a 20-second deadline.",
    expect: "After the deadline it refunds or sends anyway, whichever you pick.",
    simulated: "Nothing simulated; it waits ~30 s",
  },
  {
    id: 4,
    title: "Over-limit pull → blocked",
    what: "Family asks to take more than the Emergency jar's monthly limit; both co-signers approve.",
    expect: "The contract refuses with FastLaneCapExceeded.",
    simulated: "The request itself is a test",
  },
  {
    id: 5,
    title: "Receipt tamper detection",
    what: "Checks a stored receipt, flips one byte of the file, and checks again.",
    expect: "Hash Mismatch — Altered File. Restore puts the byte back.",
    simulated: "1-byte flip on the server copy",
  },
  {
    id: 6,
    title: `One-time family override (₱${OVERRIDE_PHP.toLocaleString()})`,
    what: "Family asks to move ₱1,500 from Emergency to Utilities with an encrypted bill; OFW approves once.",
    expect: "Moves exactly once; splits, tiers and limits stay the same; a second approval is refused.",
    simulated: "The bill is a generated test document",
  },
];

function StepIcon({ status }: { status: ProofStep["status"] }) {
  const cls = "mt-0.5 size-3.5 shrink-0";
  if (status === "running") return <Loader2 className={`${cls} animate-spin text-fg-3 motion-reduce:animate-none`} />;
  if (status === "ok") return <CheckCircle2 className={`${cls} text-verified`} />;
  if (status === "blocked") return <ShieldX className={`${cls} text-amber`} />;
  if (status === "failed") return <OctagonX className={`${cls} text-blocked`} />;
  return <Info className={`${cls} text-fg-3`} />;
}

const RUN_PILL: Record<RunState, { tone: "neutral" | "pending" | "verified" | "blocked"; text: string }> = {
  idle: { tone: "neutral", text: "Not run" },
  running: { tone: "pending", text: "Running" },
  passed: { tone: "verified", text: "Passed" },
  failed: { tone: "blocked", text: "Failed" },
};

function useProof() {
  // Steps live in a ref so push() can return a stable index synchronously.
  const stepsRef = useRef<ProofStep[]>([]);
  const [steps, setSteps] = useState<ProofStep[]>([]);
  const [run, setRun] = useState<RunState>("idle");
  const publish = () => setSteps([...stepsRef.current]);
  const ctx: ProofContext = {
    push: (step) => {
      stepsRef.current.push(step);
      publish();
      return stepsRef.current.length - 1;
    },
    update: (index, patch) => {
      stepsRef.current[index] = { ...stepsRef.current[index]!, ...patch };
      publish();
    },
  };
  const start = async (fn: (ctx: ProofContext) => Promise<ProofResult>): Promise<ProofResult> => {
    stepsRef.current = [];
    publish();
    setRun("running");
    try {
      const result = await fn(ctx);
      setRun(result.passed ? "passed" : "failed");
      return result;
    } catch (error) {
      ctx.push({ label: "Stopped", status: "failed", detail: errorText(error) });
      setRun("failed");
      return { passed: false };
    }
  };
  return { steps, run, start, ctx };
}

function ProofCard({ def, children, onRun, state, steps, disabled }: {
  def: ProofDef;
  children?: ReactNode;
  onRun: () => void;
  state: RunState;
  steps: ProofStep[];
  disabled: boolean;
}) {
  const pill = RUN_PILL[state];
  return (
    <section className="rounded-lg border border-line bg-canvas/40">
      <header className="flex items-start gap-3 px-4 pt-4">
        <span className="num flex size-6 shrink-0 items-center justify-center rounded-full border border-amber/40 text-label text-amber">{def.id}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-card-title">{def.title}</h3>
            <Pill tone={pill.tone} dot>{pill.text}</Pill>
          </div>
          <p className="mt-1 text-cell text-fg-2">{def.what}</p>
          <p className="mt-1 text-cell text-fg-3">
            <span className="text-fg-2">Expected:</span> {def.expect}
          </p>
          <p className="mt-1.5 inline-flex items-center gap-1.5 text-caption text-fg-3">
            <SimulatedBadge /> {def.simulated}
          </p>
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-4 pl-13">
        <Button size="sm" variant="secondary" busy={state === "running"} disabled={disabled} onClick={onRun}>
          <Play className="size-3.5" /> {state === "idle" ? "Run on Testnet" : "Run again"}
        </Button>
        {children}
      </div>
      {steps.length > 0 && (
        <ol className="space-y-2 border-t border-line px-4 py-3">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-2 text-cell">
              <StepIcon status={step.status} />
              <div className="min-w-0 flex-1">
                <p className={step.status === "failed" ? "text-blocked" : "text-fg"}>
                  {step.label}
                  {step.simulated && <span className="ml-1.5 align-middle"><SimulatedBadge /></span>}
                </p>
                {(step.detail || step.href) && (
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 break-all text-caption text-fg-3">
                    {step.detail && <span className={step.status === "blocked" ? "num text-amber" : "num"}>{step.detail}</span>}
                    {step.href && (
                      <a href={step.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-bright hover:underline">
                        Stellar Expert <ExternalLink className="size-3" />
                      </a>
                    )}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function JudgeDrawer() {
  const { judgeOpen, setJudgeOpen, fx, config, notify, refresh } = useApp();
  const p1 = useProof();
  const p2 = useProof();
  const p3 = useProof();
  const p4 = useProof();
  const p5 = useProof();
  const p6 = useProof();
  const [fallback, setFallback] = useState<"Refund" | "SendAtCurrent">("Refund");
  const [tampered, setTampered] = useState<string | null>(null);
  const [allRunning, setAllRunning] = useState(false);
  const [feedBusy, setFeedBusy] = useState<string | null>(null);

  const anyRunning = allRunning || [p1, p2, p3, p4, p5, p6].some((p) => p.run === "running");
  const disabled = !config?.demoControls || anyRunning;

  const after = useCallback(() => refresh(true), [refresh]);
  const run1 = () => p1.start(proofTargetHit).finally(after);
  const run2 = () => p2.start(proofSpikeBlocked).finally(after);
  const run3 = () => p3.start((ctx) => proofDeadline(ctx, fallback)).finally(after);
  const run4 = () => p4.start(proofOverCap).finally(after);
  const run5 = () =>
    p5.start(proofTamper).then((r) => {
      setTampered(r.tamperedHash ?? null);
      return r;
    });
  const run6 = () => p6.start(proofOverride).finally(after);

  const runAll = async () => {
    setAllRunning(true);
    try {
      for (const run of [run1, run2, run3, run4, run5, run6]) await run();
    } finally {
      setAllRunning(false);
    }
  };

  const restore = async () => {
    if (!tampered) return;
    const ok = await restoreTamper(p5.ctx, tampered).catch(() => false);
    if (ok) setTampered(null);
  };

  const setFeed = async (mode: "stale" | "restore") => {
    setFeedBusy(mode);
    try {
      await api.demoFx(mode);
      notify({ tone: mode === "restore" ? "verified" : "pending", title: mode === "stale" ? "Relays paused (simulated stale feed)" : "Live relay quotes restored" });
      await refresh(true);
    } catch (error) {
      notify({ tone: "blocked", title: "Demo control failed", detail: errorText(error) });
    } finally {
      setFeedBusy(null);
    }
  };

  useEffect(() => {
    if (!judgeOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setJudgeOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [judgeOpen, setJudgeOpen]);

  if (!judgeOpen) return null;
  const passed = [p1, p2, p3, p4, p5, p6].filter((p) => p.run === "passed").length;

  return (
    <div className="fixed inset-0 z-50 overscroll-contain bg-scrim" onMouseDown={() => setJudgeOpen(false)}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Judge Playground"
        className="absolute inset-y-0 right-0 flex w-full max-w-[560px] flex-col border-l border-line bg-card shadow-float"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
          <div className="flex gap-3">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand text-[#F3F6F4]">
              <FlaskConical className="size-4" aria-hidden />
            </span>
            <div>
              <h2 className="text-card-title">Judge Playground</h2>
              <p className="mt-0.5 text-cell text-fg-2">Testnet Verification Suite — Simulated Triggers Labeled</p>
              <p className="mt-1 text-caption text-fg-3">
                Every step is a real Stellar Testnet transaction signed with a Demo Testnet Key. <span className="num">{passed}</span>/6 passed this session.
              </p>
            </div>
          </div>
          <button type="button" onClick={() => setJudgeOpen(false)} aria-label="Close" className="-mr-1 rounded-md p-1.5 text-fg-3 transition-colors hover:bg-elevated hover:text-fg">
            <X className="size-4" />
          </button>
        </header>
        <div className="flex gap-1 px-5 pt-3 sm:px-6" aria-hidden>
          {[p1, p2, p3, p4, p5, p6].map((p, i) => (
            <span
              key={i}
              className={`h-1 flex-1 rounded-full transition-colors ${
                p.run === "passed" ? "bg-verified" : p.run === "failed" ? "bg-blocked" : p.run === "running" ? "bg-pending" : "bg-line"
              }`}
            />
          ))}
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-line px-5 pt-2.5 pb-3 sm:px-6">
          <p className="text-caption text-fg-3">Takes about 2–3 minutes for all six.</p>
          <Button size="sm" variant="primary" busy={allRunning} disabled={disabled} onClick={runAll}>
            <Play className="size-3.5" /> Run all 6
          </Button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">
          {!config?.demoControls && (
            <p className="rounded-lg border border-line bg-elevated px-4 py-3 text-cell text-fg-2">
              Demo signing is off on this server. Start it with <span className="mono">ENABLE_DEMO_CONTROLS=true</span> to run the proofs.
            </p>
          )}
          <ProofCard def={PROOFS[0]!} state={p1.run} steps={p1.steps} disabled={disabled} onRun={run1} />
          <ProofCard def={PROOFS[1]!} state={p2.run} steps={p2.steps} disabled={disabled} onRun={run2} />
          <ProofCard def={PROOFS[2]!} state={p3.run} steps={p3.steps} disabled={disabled} onRun={run3}>
            <div role="radiogroup" aria-label="Fallback" className="flex h-9 items-center rounded-lg border border-line bg-card p-0.5 sm:h-8">
              {(["Refund", "SendAtCurrent"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={fallback === value}
                  disabled={anyRunning}
                  onClick={() => setFallback(value)}
                  className={`h-full rounded-md px-2.5 text-[12px] font-medium ${fallback === value ? "bg-elevated text-fg" : "text-fg-3 hover:text-fg-2"}`}
                >
                  {value === "Refund" ? "Refund" : "Send anyway"}
                </button>
              ))}
            </div>
          </ProofCard>
          <ProofCard def={PROOFS[3]!} state={p4.run} steps={p4.steps} disabled={disabled} onRun={run4} />
          <ProofCard def={PROOFS[4]!} state={p5.run} steps={p5.steps} disabled={disabled} onRun={run5}>
            {tampered && (
              <Button size="sm" variant="primary" disabled={anyRunning} onClick={restore}>
                Restore file
              </Button>
            )}
          </ProofCard>
          <ProofCard def={PROOFS[5]!} state={p6.run} steps={p6.steps} disabled={disabled} onRun={run6} />

          <details className="rounded-lg border border-line px-4 py-3">
            <summary className="cursor-pointer text-cell text-fg-2">Manual price-feed controls</summary>
            <div className="mt-3 space-y-3">
              <p className="text-cell text-fg-3">
                Pause both relays so the feed goes stale. The guard refuses quotes older than 15 minutes, so the effect shows after that.
              </p>
              <div className="flex flex-wrap items-center gap-2 text-cell text-fg-3">
                Feed
                <Pill tone={fx?.demoMode === "live" ? "verified" : "pending"} dot>{fx?.demoMode ?? "—"}</Pill>
                {fx?.offChainMedian && <span className="num text-fg-2">₱{formatRate(fx.offChainMedian.rate, 4)}</span>}
                <SimulatedBadge />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" busy={feedBusy === "stale"} disabled={!config?.demoControls || feedBusy !== null} onClick={() => setFeed("stale")}>
                  Pause relays
                </Button>
                <Button size="sm" variant="primary" busy={feedBusy === "restore"} disabled={!config?.demoControls || feedBusy !== null} onClick={() => setFeed("restore")}>
                  Restore live
                </Button>
              </div>
            </div>
          </details>
          <p className="flex items-start gap-2 px-1 text-caption text-fg-3">
            <CircleDashed className="mt-0.5 size-3 shrink-0" />
            The smart-account spending-limit policy error (SpendingLimitExceeded #3221) needs a passkey wallet with that policy installed, so proof 4 uses the vault's own on-chain Emergency limit instead.
          </p>
        </div>
      </aside>
    </div>
  );
}
