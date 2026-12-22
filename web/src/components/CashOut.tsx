// Cash out: the last step of a padala. Claimed pesos sit in the family member's
// wallet; here they hand them to the cash-out partner on Stellar (a real TPHP
// payment, the way a SEP-24 withdrawal pays an anchor) and the partner "pays
// out" to GCash, Maya or a bank. The payout itself is simulated on Testnet and
// badged as such; no phone or account number is asked for or stored.

import { ArrowUpRight, Building2, Check, Send, Smartphone, Wallet } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { payAsset } from "../lib/account";
import { errorText } from "../lib/api";
import { explorer } from "../lib/explorer";
import { formatDay, formatFixed, parseAmount } from "../lib/format";
import { useApp } from "../lib/store";
import { Button, Card, Pill } from "./ui";

const METHODS = [
  { id: "gcash", label: "GCash", icon: Smartphone, eta: "usually within minutes" },
  { id: "maya", label: "Maya", icon: Smartphone, eta: "usually within minutes" },
  { id: "bank", label: "Bank (InstaPay)", icon: Building2, eta: "usually within the hour" },
] as const;
type MethodId = (typeof METHODS)[number]["id"];

interface CashOutRecord {
  hash: string;
  amount: string;
  method: MethodId;
  at: number;
}

const storageKey = (address: string) => `ratejar-cashouts-${address}`;

function loadHistory(address: string): CashOutRecord[] {
  try {
    return JSON.parse(localStorage.getItem(storageKey(address)) ?? "[]") as CashOutRecord[];
  } catch {
    return [];
  }
}

/** A stable, obviously-simulated payout reference derived from the Stellar tx hash. */
const payoutRef = (hash: string) => `SIM-${hash.slice(0, 4).toUpperCase()}-${hash.slice(-4).toUpperCase()}`;
const methodOf = (id: MethodId) => METHODS.find((m) => m.id === id) ?? METHODS[0];

type Phase = { step: "idle" } | { step: "sending" } | { step: "paying"; hash: string } | { step: "done"; record: CashOutRecord };

function Stage({ state, icon, children }: { state: "done" | "now" | "later"; icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span
        className={`grid size-7 shrink-0 place-items-center rounded-full border ${
          state === "done" ? "border-verified bg-verified text-on-action" : state === "now" ? "border-brand-bright text-brand-bright" : "border-line text-fg-3"
        }`}
      >
        {state === "done" ? <Check className="size-3.5" aria-hidden /> : state === "now" ? <span className="rj-tx-spin size-3.5 rounded-full border-2 border-current border-t-transparent" /> : icon}
      </span>
      <span className={state === "later" ? "text-fg-3" : "text-fg"}>{children}</span>
    </li>
  );
}

/** `always`: show even with an empty wallet (on the Jars page, for someone a jar pays out to). */
export function CashOutCard({ always = false }: { always?: boolean }) {
  const { account, config, pesoBalance, reloadMe, notify, mode } = useApp();
  const [method, setMethod] = useState<MethodId>("gcash");
  const [amount, setAmount] = useState("");
  const [phase, setPhase] = useState<Phase>({ step: "idle" });
  const [history, setHistory] = useState<CashOutRecord[]>([]);

  useEffect(() => {
    if (account) setHistory(loadHistory(account.address));
  }, [account]);

  // Only a household quick account holding the peso token can cash out here.
  if (mode !== "household" || !account || account.kind !== "local" || !config?.pesoAsset || !config.cashOutPartner || pesoBalance === null) return null;

  const balance = BigInt(pesoBalance);
  if (!always && balance === 0n && history.length === 0 && phase.step === "idle") return null;
  const units = parseAmount(amount);
  const tooMuch = units !== null && units > balance;
  const picked = methodOf(method);
  const busy = phase.step === "sending" || phase.step === "paying";

  const cashOut = async () => {
    if (!units || tooMuch) return;
    setPhase({ step: "sending" });
    try {
      const hash = await payAsset(account, config.pesoAsset!, config.cashOutPartner!, units, config.rpcUrl, config.networkPassphrase);
      setPhase({ step: "paying", hash });
      // The partner's payout to GCash/bank is simulated; a short pause stands in for it.
      await new Promise((r) => setTimeout(r, 1_400));
      const record: CashOutRecord = { hash, amount: units.toString(), method, at: Date.now() };
      const next = [record, ...loadHistory(account.address)].slice(0, 10);
      localStorage.setItem(storageKey(account.address), JSON.stringify(next));
      setHistory(next);
      setPhase({ step: "done", record });
      setAmount("");
      await reloadMe();
    } catch (error) {
      setPhase({ step: "idle" });
      notify({ tone: "blocked", title: "Cash-out failed", detail: errorText(error) });
    }
  };

  return (
    <Card
      id="cash-out"
      title="Cash out"
      className="scroll-mt-24"
      action={<Pill tone="pending">Payout simulated on Testnet</Pill>}
    >
      <div className="grid gap-6 md:grid-cols-[1fr_1.2fr]">
        <div>
          <p className="text-label text-fg-3">In your wallet</p>
          <p className="num mt-1 text-kpi">₱{formatFixed(balance)}</p>
          <p className="mt-1 text-caption text-fg-2">Pesos you claimed from your jars. Send them to GCash, Maya or your bank.</p>

          {history.length > 0 && (
            <div className="mt-5">
              <p className="text-label text-fg-3">Recent cash-outs</p>
              <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
                {history.slice(0, 4).map((r) => (
                  <li key={r.hash} className="flex items-center justify-between gap-3 px-3 py-2 text-cell">
                    <span className="text-fg-2">
                      {formatDay(Math.floor(r.at / 1000))} · {methodOf(r.method).label}
                    </span>
                    <a href={explorer.tx(r.hash)} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-1 text-fg hover:underline">
                      ₱{formatFixed(r.amount)} <ArrowUpRight className="size-3" aria-hidden />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {phase.step === "idle" ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void cashOut();
            }}
          >
            <fieldset>
              <legend className="text-label text-fg-3">Send to</legend>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {METHODS.map((m) => (
                  <label
                    key={m.id}
                    className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border px-2 py-3 text-center text-cell transition-colors ${
                      method === m.id ? "border-brand-bright bg-brand-bright/5 text-fg" : "border-line text-fg-2 hover:border-line-hover"
                    }`}
                  >
                    <input type="radio" name="cashout-method" value={m.id} checked={method === m.id} onChange={() => setMethod(m.id)} className="sr-only" />
                    <m.icon className="size-4" aria-hidden />
                    {m.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <div className="flex gap-2">
                <input
                  className="field"
                  inputMode="decimal"
                  placeholder="Amount (pesos, ₱)"
                  aria-label="Amount to cash out in pesos"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
                <Button type="button" variant="secondary" disabled={balance === 0n} onClick={() => setAmount(formatFixed(balance, 2).replace(/,/g, ""))}>
                  All
                </Button>
              </div>
              {tooMuch && <p className="mt-1.5 text-caption text-blocked">That's more than your wallet holds.</p>}
              {balance === 0n && <p className="mt-1.5 text-caption text-fg-3">Claim from one of your jars first; the pesos land here.</p>}
            </div>
            <Button type="submit" variant="action" className="w-full" disabled={!units || tooMuch}>
              <Send className="size-4" aria-hidden /> Cash out {units && !tooMuch ? `₱${formatFixed(units)}` : ""} to {picked.label}
            </Button>
            <p className="text-caption text-fg-3">
              Your pesos go to the cash-out partner on Stellar (real Testnet transaction). Its payout to {picked.label} is simulated; a live
              version would use a licensed peso anchor (SEP-24).
            </p>
          </form>
        ) : phase.step === "done" ? (
          <div className="rounded-lg border border-verified/30 bg-verified/5 p-5">
            <p className="flex items-center gap-2 text-card-title text-fg">
              <Check className="size-5 text-verified" aria-hidden /> ₱{formatFixed(phase.record.amount)} on its way to {methodOf(phase.record.method).label}
            </p>
            <dl className="mt-4 space-y-2 text-cell">
              <div className="flex justify-between gap-3">
                <dt className="text-fg-3">Arrives</dt>
                <dd className="text-fg">{methodOf(phase.record.method).eta}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-fg-3">Payout reference</dt>
                <dd className="mono text-fg">
                  {payoutRef(phase.record.hash)} <span className="text-pending">(simulated)</span>
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-fg-3">Hand-off on Stellar</dt>
                <dd>
                  <a href={explorer.tx(phase.record.hash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-fg hover:underline">
                    View receipt <ArrowUpRight className="size-3.5" aria-hidden />
                  </a>
                </dd>
              </div>
            </dl>
            <Button variant="secondary" size="sm" className="mt-5" onClick={() => setPhase({ step: "idle" })}>
              Done
            </Button>
          </div>
        ) : (
          <ol className="space-y-3 self-center text-cell" aria-live="polite">
            <Stage state={phase.step === "sending" ? "now" : "done"} icon={<Wallet className="size-3.5" aria-hidden />}>
              Sending your pesos to the cash-out partner
            </Stage>
            <Stage state={phase.step === "paying" ? "now" : "later"} icon={<Smartphone className="size-3.5" aria-hidden />}>
              Partner pays out to {picked.label} <span className="text-pending">(simulated)</span>
            </Stage>
          </ol>
        )}
      </div>
      {busy && <span className="sr-only">Cashing out, please wait</span>}
    </Card>
  );
}
