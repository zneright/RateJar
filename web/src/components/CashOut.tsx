// Cash out: the last step of a padala. Claimed pesos sit in the family member's
// wallet; here they hand them to the cash-out partner on Stellar (a real TPHP
// payment, the way a SEP-24 withdrawal pays an anchor) and the partner "pays
// out" to GCash, Maya or a bank. The payout itself is simulated on Testnet and
// badged as such; no phone or account number is asked for or stored.

import { ArrowUpRight, Building2, Check, Send, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatDay, formatFixed, parseAmount } from "../lib/format";
import { useApp } from "../lib/store";
import { Button, Card, DemoKeyBadge, Pill } from "./ui";

const METHODS = [
  { id: "gcash", label: "GCash", icon: Smartphone, eta: "usually within minutes" },
  { id: "maya", label: "Maya", icon: Smartphone, eta: "usually within minutes" },
  { id: "bank", label: "Bank (InstaPay)", icon: Building2, eta: "usually within the hour" },
] as const;
type MethodId = (typeof METHODS)[number]["id"];

/** One finished cash-out, as the server lists it. */
type CashOut = Awaited<ReturnType<typeof api.cashOuts>>["cashOuts"][number];

/** A stable, obviously-simulated payout reference derived from the Stellar tx hash. */
const payoutRef = (hash: string) => `SIM-${hash.slice(0, 4).toUpperCase()}-${hash.slice(-4).toUpperCase()}`;
const methodOf = (id: MethodId) => METHODS.find((m) => m.id === id) ?? METHODS[0];

/** `always`: show even with an empty wallet (on the Jars page, for someone a jar pays out to). */
export function CashOutCard({ always = false }: { always?: boolean }) {
  const { account, config, pesoBalance, mode, role, act, canSign, tx } = useApp();
  const [method, setMethod] = useState<MethodId>("gcash");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ hash: string; url: string; amount: bigint; method: MethodId } | null>(null);
  const [history, setHistory] = useState<CashOut[]>([]);
  const [demoPesos, setDemoPesos] = useState<string | null>(null);
  const demo = mode === "demo";
  const demoFamily = demo && role === "family";
  // Re-read after every finished transaction (a claim adds pesos, a cash-out spends them).
  const settled = tx?.stage === "done" ? tx.result?.hash : undefined;

  useEffect(() => {
    let live = true;
    if (demoFamily) {
      api.demoWallet().then((w) => live && setDemoPesos(w.pesoBalance)).catch(() => undefined);
    } else if (mode === "household" && account) {
      api.cashOuts().then((r) => live && setHistory(r.cashOuts)).catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [demoFamily, mode, account, settled]);

  const wallet = demo ? (demoFamily ? demoPesos : null) : pesoBalance;
  if (!config?.pesoAsset || !config.cashOutPartner || wallet === null) return null;

  const balance = BigInt(wallet);
  if (!always && balance === 0n && history.length === 0 && !done) return null;
  const units = parseAmount(amount);
  const tooMuch = units !== null && units > balance;
  const picked = methodOf(method);

  const cashOut = async () => {
    if (!units || tooMuch) return;
    setBusy(true);
    const result = await act("cash_out", { amount: units.toString(), target: method }, `₱${formatFixed(units)} handed to the cash-out partner`);
    setBusy(false);
    if (!result) return;
    setDone({ hash: result.hash, url: result.url, amount: units, method });
    setAmount("");
  };

  return (
    <Card
      id="cash-out"
      title="Cash out"
      className="scroll-mt-24"
      action={
        <span className="flex flex-wrap items-center justify-end gap-2">
          {demo && <DemoKeyBadge />}
          <Pill tone="pending">Payout simulated on Testnet</Pill>
        </span>
      }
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
                    <span className="num text-fg-2">
                      {formatDay(r.createdAt)} · {r.summary.replace("Cash out ", "")}
                    </span>
                    <a href={r.url} target="_blank" rel="noreferrer" aria-label={`Receipt: ${r.summary}`} className="shrink-0 text-fg hover:underline">
                      <ArrowUpRight className="size-3.5" aria-hidden />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {!done ? (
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
            <Button type="submit" variant="action" className="w-full" busy={busy} disabled={!units || tooMuch || !canSign}>
              <Send className="size-4" aria-hidden /> Cash out {units && !tooMuch ? `₱${formatFixed(units)}` : ""} to {picked.label}
            </Button>
            <p className="text-caption text-fg-3">
              Your pesos go to the cash-out partner on Stellar (real Testnet transaction). Its payout to {picked.label} is simulated; a live
              version would use a licensed peso anchor (SEP-24).
            </p>
          </form>
        ) : (
          <div className="rounded-lg border border-verified/30 bg-verified/5 p-5">
            <p className="flex items-center gap-2 text-card-title text-fg">
              <Check className="size-5 text-verified" aria-hidden /> ₱{formatFixed(done.amount)} on its way to {methodOf(done.method).label}
            </p>
            <dl className="mt-4 space-y-2 text-cell">
              <div className="flex justify-between gap-3">
                <dt className="text-fg-3">Arrives</dt>
                <dd className="text-fg">{methodOf(done.method).eta}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-fg-3">Payout reference</dt>
                <dd className="mono text-fg">
                  {payoutRef(done.hash)} <span className="text-pending">(simulated)</span>
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-fg-3">Hand-off on Stellar</dt>
                <dd>
                  <a href={done.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-fg hover:underline">
                    View receipt <ArrowUpRight className="size-3.5" aria-hidden />
                  </a>
                </dd>
              </div>
            </dl>
            <Button variant="secondary" size="sm" className="mt-5" onClick={() => setDone(null)}>
              Done
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
