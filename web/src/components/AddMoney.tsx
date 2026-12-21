// "Add money": how a sender tops up their RateJar balance before sending.
// In production this is a cash-in through a licensed partner (a SEP-24
// anchor: bank, card or e-wallet). On Testnet there is no real money, so the
// only working method mints test dollars, and it says so.

import { Building2, Coins, Plus } from "lucide-react";
import { useState } from "react";
import { errorText } from "../lib/api";
import { fundAccount } from "../lib/fund";
import { formatUnits } from "../lib/format";
import { useApp } from "../lib/store";
import { Button, Modal, Pill } from "./ui";

const PRESETS = [50, 100, 200, 500];
const MAX = 500;

export function AddMoneyButton({ size = "sm", variant = "action", className = "" }: { size?: "sm" | "md"; variant?: "action" | "secondary"; className?: string }) {
  const { account, config } = useApp();
  const [open, setOpen] = useState(false);
  if (!account || config?.tokenMode !== "test") return null;
  return (
    <>
      <Button size={size} variant={variant} className={className} onClick={() => setOpen(true)}>
        <Plus className="size-3.5" aria-hidden /> Add money
      </Button>
      <AddMoneyDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function AddMoneyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { account, config, balance, reloadMe, notify } = useApp();
  const [amount, setAmount] = useState("100");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dollars = Number(amount);
  const valid = Number.isInteger(dollars) && dollars >= 1 && dollars <= MAX;

  const add = async () => {
    if (!account || !config || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await fundAccount(account, config, dollars);
      notify({ tone: "verified", title: `Added $${dollars} (Testnet)`, href: url, detail: "Simulated cash-in: test dollars with no real value." });
      await reloadMe();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Add money" width="max-w-md">
      <div className="space-y-5">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-cell text-fg-2">Your balance</p>
          <p className="num text-kpi">
            ${balance === null ? "—" : formatUnits(balance)} <span className="text-cell font-normal text-fg-3">USD</span>
          </p>
        </div>

        <div>
          <p className="label">How much?</p>
          <div className="grid grid-cols-4 gap-2">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setAmount(String(p))}
                aria-pressed={amount === String(p)}
                className={`num h-10 rounded-lg border text-cell font-medium transition-colors ${
                  amount === String(p) ? "border-brand-bright bg-elevated text-fg" : "border-line text-fg-2 hover:border-line-hover"
                }`}
              >
                ${p}
              </button>
            ))}
          </div>
          <label className="mt-3 block">
            <span className="sr-only">Other amount in dollars</span>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-3">$</span>
              <input
                className="field num pl-7"
                inputMode="numeric"
                name="amount"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>
          </label>
          {!valid && amount !== "" && <p className="mt-1.5 text-caption text-blocked">Enter a whole amount from $1 to ${MAX}.</p>}
        </div>

        <fieldset>
          <legend className="label">From</legend>
          <div className="space-y-2">
            <div aria-disabled="true" className="flex items-start gap-3 rounded-lg border border-line p-3 opacity-60">
              <Building2 className="mt-0.5 size-4 shrink-0 text-fg-3" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-cell font-medium text-fg">Bank, card or e-wallet</p>
                <p className="text-caption text-fg-3">Needs a licensed cash-in partner (a Stellar SEP-24 anchor). Not available on Testnet.</p>
              </div>
              <Pill tone="neutral">Mainnet</Pill>
            </div>
            <div className="flex items-start gap-3 rounded-lg border border-brand-bright bg-elevated p-3">
              <Coins className="mt-0.5 size-4 shrink-0 text-brand-bright" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-cell font-medium text-fg">Testnet top-up</p>
                <p className="text-caption text-fg-3">Adds test dollars (TUSDC) with no real value, so you can try sending.</p>
              </div>
              <Pill tone="pending">Simulated on Testnet</Pill>
            </div>
          </div>
        </fieldset>

        {error && <p className="rounded-lg border border-blocked/30 bg-blocked/10 px-3 py-2 text-cell text-blocked">{error}</p>}

        <Button variant="action" className="w-full" busy={busy} disabled={!valid} onClick={add}>
          Add ${valid ? dollars : "…"}
        </Button>
      </div>
    </Modal>
  );
}
