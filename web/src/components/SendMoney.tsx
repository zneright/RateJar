// "Send money" (a padala) on Family Jars. One form, two ways:
// - Send now: lock the money and settle it at today's guard-checked rate right
//   away (an order with a target 0.3% under today's rate, triggered at once;
//   if the price check refuses, the keeper retries until the 1-hour deadline,
//   then refunds).
// - Wait for a good rate: lock the money until $1 reaches your target, up to a
//   date you pick, then it settles by itself.
// Either way the money splits into this family's jars by the percentages here.

import { Clock, Zap } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, errorText } from "../lib/api";
import { sha256Text } from "../lib/crypto";
import { applySpread, convertToPhp, formatFixed, formatRate, formatUnits, parseAmount } from "../lib/format";
import { jarLabel } from "../lib/jars";
import { loadDefaultSplit, normalizeSplits } from "../lib/jarPlanner";
import { useApp } from "../lib/store";
import { AddMoneyButton } from "./AddMoney";
import { JarVessel } from "./JarVessel";
import { Button, DemoKeyBadge, Field, RoleNote } from "./ui";

function median(values: bigint[]): bigint | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2n;
}

/** Today's rate: the median of the signed relays, else the guard's last accepted rate. */
export function useMidRate(): bigint | null {
  const { fx, state } = useApp();
  const relayRates = useMemo(() => (fx?.relays ?? []).filter((q) => !q.simulated).map((q) => BigInt(q.rate)), [fx]);
  return median(relayRates) ?? (state?.lastAccepted ? BigInt(state.lastAccepted.rate) : null);
}

/** "Send now" aims 0.3% under today's rate so a small tick down still settles. */
const NOW_CUSHION_BPS = 30n;
const HOUR = 3_600_000;

const DAY = 86_400_000;
const SEND_BY_PRESETS = [
  { label: "Tomorrow", ms: DAY },
  { label: "In 3 days", ms: 3 * DAY },
  { label: "In a week", ms: 7 * DAY },
  { label: "In a month", ms: 30 * DAY },
];

/** datetime-local wants local wall-clock time with no zone. */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function SendMoneyForm({ onTarget }: { onTarget?: (rate: bigint | null) => void }) {
  const { state, act, role, notify, canSign, mode, balance, household, refresh, trackTx, account, nameOf } = useApp();
  const midRate = useMidRate();
  const [when, setWhen] = useState<"now" | "rate">("now");
  const [editFee, setEditFee] = useState(false);
  const jars = state?.jars ?? [];
  const [amount, setAmount] = useState("10");
  const [target, setTarget] = useState("");
  const [spread, setSpread] = useState("1");
  // Like a calendar invite: pick the latest date and time to wait until.
  const [sendBy, setSendBy] = useState(() => toLocalInput(new Date(Date.now() + DAY)));
  const [fallback, setFallback] = useState<"Refund" | "SendAtCurrent">("Refund");
  const [splits, setSplits] = useState<Record<number, string>>({});
  // Seed the split from the one chosen at jar setup, or share it evenly.
  const jarKey = jars.map((j) => j.id).join(",");
  useEffect(() => {
    if (jars.length === 0) return;
    const saved = loadDefaultSplit(household && mode === "household" ? `${household.vaultId}:${household.familyId}` : "");
    const usable = saved && jars.every((j) => j.id in saved) && jars.reduce((t, j) => t + (saved[j.id] ?? 0), 0) === 100;
    const even = normalizeSplits(jars.map(() => 1));
    setSplits(Object.fromEntries(jars.map((j, i) => [j.id, String(usable ? saved![j.id] : even[i])])));
  }, [jarKey]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target && midRate) setTarget(formatRate(midRate, 2));
  }, [midRate, target]);

  const nowTarget = midRate ? (midRate * (10_000n - NOW_CUSHION_BPS)) / 10_000n : null;
  const targetRate = when === "now" ? nowTarget : parseAmount(target, 7);
  const spreadBps = spread.trim() === "" ? NaN : Math.round(Number(spread) * 100);
  const amountUnits = parseAmount(amount);
  const splitTotal = jars.reduce((sum, jar) => sum + (Number(splits[jar.id]) || 0), 0);
  const effective = targetRate && Number.isFinite(spreadBps) ? applySpread(targetRate, spreadBps) : null;
  // Floor: the effective rate may slip at most 0.5% below the quoted effective target.
  const floor = effective ? (effective * 9_950n) / 10_000n : null;
  const netPhp = effective && amountUnits ? convertToPhp(amountUnits, effective) : null;

  useEffect(() => onTarget?.(targetRate), [targetRate, onTarget]);

  const sendByTime = new Date(sendBy).getTime();
  const sendByError = when === "now" ? null : !Number.isFinite(sendByTime)
    ? "Pick a date and time"
    : sendByTime < Date.now() + 5 * 60_000
      ? "At least 5 minutes from now"
      : sendByTime > Date.now() + 90 * DAY
        ? "At most 90 days from now"
        : null;

  const valid =
    amountUnits !== null && amountUnits > 0n && targetRate !== null && targetRate > 0n &&
    spreadBps >= 0 && spreadBps <= 1000 && splitTotal === 100 && sendByError === null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || !state || !floor) return;
    setBusy(true);
    try {
      // Travel-Rule stub: parties are hashed with a per-order salt before they
      // ever leave the browser; only the attestation's SHA-256 goes on-chain.
      const salt = crypto.randomUUID();
      const family = jars[0]?.recipient ?? "";
      const attestation = await api.attest({
        partnerId: "ratejar-demo-partner",
        senderHash: await sha256Text(`${state.vault.owner}:${salt}`),
        recipientHash: await sha256Text(`${family}:${salt}`),
        amountUsdc: amount,
      });
      const created = await act(
        "create_order",
        {
          amount: amountUnits!.toString(),
          targetRate: targetRate!.toString(),
          partnerSpreadBps: spreadBps,
          minEffectiveRate: floor.toString(),
          splits: jars
            .filter((jar) => Number(splits[jar.id]) > 0)
            .map((jar) => ({ jarId: jar.id, bps: Number(splits[jar.id]) * 100 })),
          deadlineTs: Math.floor((when === "now" ? Date.now() + HOUR : new Date(sendBy).getTime()) / 1000),
          fallback: when === "now" ? "Refund" : fallback,
          attestationHash: attestation.hash,
        },
        when === "now" ? "Money locked. Sending it now…" : `Locked. It sends when $1 reaches ₱${formatRate(targetRate!, 2)}`,
      );
      // Send now: settle at once instead of waiting for the keeper's next pass.
      if (when === "now" && created?.result !== undefined) {
        const base = { method: "trigger_order", passkey: mode === "household" && account?.kind === "passkey" };
        trackTx({ ...base, stage: "send" });
        try {
          const sent = await api.triggerOrder(Number(created.result));
          trackTx({ ...base, stage: "done", result: { hash: sent.hash, url: sent.url } });
          notify({ tone: "verified", title: "Sent to the jars at today's rate", href: sent.url, detail: sent.hash });
        } catch (error) {
          trackTx(null);
          notify({
            tone: "pending",
            title: "Locked, sending shortly",
            detail: `The price check didn't pass this second (${errorText(error)}). RateJar keeps trying for an hour, then refunds.`,
          });
        }
        await refresh(true);
      }
    } catch (error) {
      notify({ tone: "blocked", title: "Could not create order", detail: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  if (role !== "ofw") {
    return mode === "household" ? <RoleNote>Only the family member abroad (the OFW sender) sends money. You'll see each padala here when it lands in your jars.</RoleNote> : <RoleNote>Only the OFW sender sends money. Tap <strong className="text-fg">OFW Sender</strong> at the top to try it.</RoleNote>;
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <fieldset>
        <legend className="label">When should it send?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ["now", Zap, "Send now", "At today's checked rate, in about a minute."],
              ["rate", Clock, "Wait for a good rate", "Locked until $1 reaches your target."],
            ] as const
          ).map(([value, Icon, title, line]) => (
            <label
              key={value}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors ${
                when === value ? "border-brand-bright bg-elevated" : "border-line hover:border-line-hover"
              }`}
            >
              <input type="radio" name="when" className="sr-only" checked={when === value} onChange={() => setWhen(value)} />
              <Icon className={`mt-0.5 size-4 shrink-0 ${when === value ? "text-brand-bright" : "text-fg-3"}`} aria-hidden />
              <span>
                <span className="block text-cell font-medium text-fg">{title}</span>
                <span className="block text-caption text-fg-3">{line}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="How much to send ($)"
          hint={mode === "household" && balance !== null ? `You have $${formatUnits(balance)}` : undefined}
        >
          <div className="flex gap-2">
            <input className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            {mode === "household" && <AddMoneyButton variant="secondary" className="h-auto shrink-0" />}
          </div>
        </Field>
        {editFee ? (
          <Field label="Cash-out partner fee (%)" hint="What the partner keeps for paying out pesos. Up to 10%.">
            <input className="field" inputMode="decimal" value={spread} onChange={(e) => setSpread(e.target.value)} />
          </Field>
        ) : (
          <div className="flex flex-col justify-center text-cell text-fg-2 sm:pt-6">
            <span>
              Cash-out partner fee <span className="num font-medium text-fg">{spread || "0"}%</span>{" "}
              <button type="button" className="text-brand-bright hover:underline" onClick={() => setEditFee(true)}>
                change
              </button>
            </span>
            <span className="text-caption text-fg-3">Already taken out of what your family gets.</span>
          </div>
        )}
        {when === "rate" && (
          <>
            <Field label="Send when $1 reaches (₱)" hint={midRate ? `Today $1 = ₱${formatRate(midRate, 2)}` : undefined}>
              <input className="field" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
            </Field>
        <Field label="Wait until" hint={sendByError ? <span className="text-blocked">{sendByError}</span> : "The latest time to wait for your rate. Up to 90 days."}>
          <input
            className={`field num ${sendByError ? "border-blocked" : ""}`}
            type="datetime-local"
            name="send-by"
            value={sendBy}
            min={toLocalInput(new Date(Date.now() + 5 * 60_000))}
            max={toLocalInput(new Date(Date.now() + 90 * DAY))}
            aria-invalid={sendByError !== null}
            onChange={(e) => setSendBy(e.target.value)}
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SEND_BY_PRESETS.map((p) => {
              const value = toLocalInput(new Date(Date.now() + p.ms));
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setSendBy(value)}
                  className="rounded-md border border-line px-2 py-1 text-[12px] text-fg-2 transition-colors hover:border-line-hover hover:text-fg"
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </Field>
          </>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-lg border border-line bg-elevated p-4 text-[13px]">
        <div>
          <p className="text-fg-3">{when === "now" ? "Today's rate (at least)" : "Your rate"}</p>
          <p className="num mt-0.5 text-fg">{targetRate ? `₱${formatRate(targetRate)}` : "—"}</p>
        </div>
        <div>
          <p className="text-fg-3">After the fee</p>
          <p className="num mt-0.5 text-fg">{effective ? `₱${formatRate(effective)}` : "—"}</p>
        </div>
        <div>
          <p className="text-fg-3">Family gets about</p>
          <p className="num mt-0.5 text-fg">{netPhp ? `₱${formatFixed(netPhp)}` : "—"}</p>
        </div>
        <div>
          <p className="text-fg-3" title="min_effective_rate, enforced by the contract">Never sends below</p>
          <p className="num mt-0.5 text-fg">{floor ? `₱${formatRate(floor)}` : "—"}</p>
        </div>
      </div>

      <fieldset>
        <legend className="label">Pour into jars (must total 100%)</legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(96px,1fr))] gap-3">
          {jars.map((jar) => (
            <label key={jar.id} className="flex flex-col items-center rounded-lg border border-line bg-canvas/40 px-3 pt-3 pb-3">
              <JarVessel fill={Math.min(100, Number(splits[jar.id]) || 0) / 100} tier={jar.tier} width={44} />
              <span className="mt-2 text-label text-fg-2">{jarLabel(jar.kind)}</span>
              <span className="text-caption text-fg-3">
                to {jar.recipient === account?.address ? "you" : nameOf(jar.recipient) ?? `${jar.recipient.slice(0, 4)}…${jar.recipient.slice(-4)}`}
              </span>
              <span className="num mb-2 text-caption text-fg-3">
                {netPhp && Number(splits[jar.id]) > 0 ? `≈ ₱${formatFixed((netPhp * BigInt(Math.round(Number(splits[jar.id]) * 100))) / 10_000n)}` : " "}
              </span>
              <div className="relative w-full">
                <input
                  className="field pr-7"
                  inputMode="numeric"
                  value={splits[jar.id] ?? "0"}
                  onChange={(e) => setSplits((s) => ({ ...s, [jar.id]: e.target.value }))}
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-fg-3">%</span>
              </div>
            </label>
          ))}
        </div>
        <p className={`mt-2 text-label ${splitTotal === 100 ? "text-fg-3" : "text-blocked"}`}>
          Total <span className="num">{splitTotal}%</span>
          {splitTotal !== 100 && (splitTotal < 100 ? ` · ${100 - splitTotal}% still to pour` : ` · ${splitTotal - 100}% over`)}
        </p>
      </fieldset>

      {when === "rate" && (
      <fieldset>
        <legend className="label">If your rate doesn't come in time</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ["Refund", "Give my money back"],
              ["SendAtCurrent", "Send anyway at that day's rate"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] ${fallback === value ? "border-line-hover bg-elevated text-fg" : "border-line text-fg-2"}`}>
              <input type="radio" name="fallback" checked={fallback === value} onChange={() => setFallback(value)} className="accent-brand-bright" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <DemoKeyBadge />
        <Button type="submit" variant="action" className="w-full sm:w-auto" busy={busy} disabled={!valid || !canSign}>
          {when === "now" ? "Send now" : "Lock money & wait for my rate"}
        </Button>
      </div>
    </form>
  );
}



