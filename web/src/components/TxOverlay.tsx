// Full-screen "working on it" screen for every vault transaction: what is
// happening, which step it is on (get ready -> sign -> send -> done), and a
// link to the ledger when it lands. A claim ends with the 3D jar burst.

import { ArrowRight, ArrowUpRight, Check, Fingerprint, KeyRound, Send, Sparkles } from "lucide-react";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { jarLabel, jarMoney } from "../lib/jars";
import { useApp, type TxProgress } from "../lib/store";
import { BrandMark } from "./BrandMark";
import { JarVessel } from "./JarVessel";

const ClaimBurst3D = lazy(() => import("./ClaimBurst3D"));

const TITLES: Record<string, [working: string, done: string]> = {
  create_order: ["Locking your money", "Money locked"],
  trigger_order: ["Sending to the jars", "Sent to the jars"],
  claim_from_jar: ["Taking money out", "Money claimed"],
  deposit_to_jar: ["Putting money in the jar", "Money in the jar"],
  create_jar: ["Making a jar", "Jar ready"],
  cancel_order: ["Cancelling", "Cancelled"],
  set_jar_recipient: ["Changing who it pays", "Saved"],
  request_override: ["Asking the co-signers", "Request sent"],
  approve_override: ["Approving", "Approved"],
  set_emergency_cosigners: ["Saving the co-signers", "Co-signers saved"],
  set_pq_guardian: ["Updating the lock", "Lock updated"],
  cash_out: ["Cashing out", "Handed to the cash-out partner"],
  emergency_freeze: ["Updating the freeze", "Done"],
  assign_pesos: ["Putting money in the jar", "Money in the jar"],
  recover_usdc: ["Returning your dollars", "Back in your wallet"],
  record_receipt: ["Recording the receipt", "Receipt recorded"],
};

type Stage = TxProgress["stage"];
const ORDER: Stage[] = ["prepare", "sign", "send", "done"];

function Step({ state, icon, children }: { state: "done" | "now" | "later"; icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span
        className={`grid size-7 shrink-0 place-items-center rounded-full border ${
          state === "done"
            ? "border-verified bg-verified text-on-action"
            : state === "now"
              ? "border-brand-bright text-brand-bright"
              : "border-line text-fg-3"
        }`}
      >
        {state === "done" ? <Check className="size-3.5" aria-hidden /> : state === "now" ? <span className="rj-tx-spin size-3.5 rounded-full border-2 border-current border-t-transparent" /> : icon}
      </span>
      <span className={state === "later" ? "text-fg-3" : "text-fg"}>{children}</span>
    </li>
  );
}

export function TxOverlay() {
  const { tx, trackTx, state, config } = useApp();
  const done = tx?.stage === "done";

  useEffect(() => {
    if (!done) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && trackTx(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [done, trackTx]);

  if (!tx) return null;
  const [working, finished] = TITLES[tx.method] ?? ["Saving to Stellar", "Saved on Stellar"];
  const at = ORDER.indexOf(tx.stage);
  const stateOf = (s: Stage) => (ORDER.indexOf(s) < at || done ? "done" : ORDER.indexOf(s) === at ? "now" : "later");

  const isClaim = tx.method === "claim_from_jar";
  const jar = isClaim ? state?.jars.find((j) => j.id === Number(tx.args?.jarId)) : undefined;
  const amount = typeof tx.args?.amount === "string" ? jarMoney(state).format(tx.args.amount) : null;
  const subtitle = isClaim && done
    ? `${amount ?? "Money"} out of ${jar ? jarLabel(jar.kind) : "the jar"}, at the rate locked when it was sent.`
    : done
      ? "Recorded on the Stellar Testnet ledger."
      : tx.stage === "sign" && tx.passkey
        ? "Your device will ask for your fingerprint, face or PIN."
        : "This usually takes a few seconds.";

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-scrim p-4 backdrop-blur-sm"
      onClick={done ? () => trackTx(null) : undefined}
    >
      <div
        role="status"
        aria-live="polite"
        className="rj-tx-in w-full max-w-sm overflow-hidden rounded-2xl border border-line bg-card shadow-float"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative grid h-44 place-items-center border-b border-line bg-elevated">
          {isClaim && done ? (
            <Suspense fallback={<JarVessel fill={0.5} tier={jar?.tier ?? "Everyday"} width={84} />}>
              <ClaimBurst3D
                className="size-full"
                fill={0.7}
                locked={jar?.tier === "Locked"}
                fallback={<JarVessel fill={0.5} tier={jar?.tier ?? "Everyday"} width={84} />}
              />
            </Suspense>
          ) : done ? (
            <span className="rj-tx-pop grid size-16 place-items-center rounded-full bg-verified text-on-action">
              <Check className="size-8" aria-hidden />
            </span>
          ) : (
            <BrandMark size={72} motion="loop" />
          )}
          {isClaim && done && (
            <Sparkles className="absolute top-3 right-3 size-4 text-amber" aria-hidden />
          )}
        </div>
        <div className="p-6">
          <p className="text-card-title text-fg">{done ? finished : `${working}…`}</p>
          <p className="mt-1 text-cell text-fg-2">{subtitle}</p>
          <ol className="mt-5 space-y-3 text-cell">
            <Step state={stateOf("prepare")} icon={<KeyRound className="size-3.5" aria-hidden />}>
              Getting it ready
            </Step>
            <Step state={stateOf("sign")} icon={tx.passkey ? <Fingerprint className="size-3.5" aria-hidden /> : <KeyRound className="size-3.5" aria-hidden />}>
              {tx.passkey ? "Confirm with your passkey" : "Signing with your key"}
            </Step>
            <Step state={stateOf("send")} icon={<Send className="size-3.5" aria-hidden />}>
              Sending to Stellar
            </Step>
          </ol>
          {isClaim && done && config?.cashOutPartner && jarMoney(state).peso && (
            <button
              type="button"
              onClick={() => {
                trackTx(null);
                requestAnimationFrame(() => document.getElementById("cash-out")?.scrollIntoView({ behavior: "smooth" }));
              }}
              className="mt-5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-action text-sm font-medium text-on-action hover:bg-action-hover"
            >
              Cash out to GCash or bank <ArrowRight className="size-4" aria-hidden />
            </button>
          )}
          {done && (
            <div className="mt-5 flex items-center justify-between gap-3">
              {tx.result?.url ? (
                <a href={tx.result.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-cell text-fg-2 hover:text-fg">
                  View receipt <ArrowUpRight className="size-3.5" aria-hidden />
                </a>
              ) : (
                <span />
              )}
              <button type="button" onClick={() => trackTx(null)} className="text-cell font-medium text-brand-bright hover:underline">
                Close
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
