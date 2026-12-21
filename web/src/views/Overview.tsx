import { ArrowUpRight, Ban, ListOrdered, Zap } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageHeader } from "../components/Shell";
import { Button, Card, DemoKeyBadge, EmptyState, Field, Pill, RoleNote, Skeleton, Stat, TxLink, type Tone } from "../components/ui";
import { api, errorText, type Order } from "../lib/api";
import { sha256Text } from "../lib/crypto";
import {
  applySpread,
  convertToPhp,
  formatCountdown,
  formatRate,
  formatTime,
  formatFixed,
  formatUnits,
  formatUsdc,
  parseAmount,
  RATE_SCALE,
} from "../lib/format";
import { jarLabel } from "../lib/jars";
import { JarVessel } from "../components/JarVessel";
import { AddMoneyButton } from "../components/AddMoney";
import { loadDefaultSplit, normalizeSplits } from "../lib/jarPlanner";
import { useApp, useNow } from "../lib/store";
import { explorer } from "../lib/explorer";
import { useChartColors } from "../lib/theme";

const STATUS_TEXT: Record<Order["status"], string> = {
  Pending: "Waiting for rate",
  Settled: "Sent to jars",
  Refunded: "Refunded",
  Cancelled: "Cancelled",
};

const STATUS_TONE: Record<Order["status"], Tone> = {
  Pending: "pending",
  Settled: "verified",
  Refunded: "neutral",
  Cancelled: "neutral",
};

function median(values: bigint[]): bigint | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2n;
}

// ----- Rate chart -------------------------------------------------------------

function RateChart({ target }: { target: bigint | null }) {
  const c = useChartColors();
  const [points, setPoints] = useState<{ t: number; relay_a?: number; relay_b?: number }[] | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .fxHistory(24)
        .then(({ points: raw }) => {
          if (!alive) return;
          const byTime = new Map<number, { t: number; relay_a?: number; relay_b?: number }>();
          for (const p of raw) {
            const bucket = Math.floor(p.observedAt / 60) * 60;
            const row = byTime.get(bucket) ?? { t: bucket };
            row[p.source as "relay_a" | "relay_b"] = Number(p.rate) / Number(RATE_SCALE);
            byTime.set(bucket, row);
          }
          setPoints([...byTime.values()].sort((a, b) => a.t - b.t));
        })
        .catch(() => alive && setPoints([]));
    load();
    const timer = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (points === null) return <Skeleton className="h-[260px] w-full" />;
  if (points.length < 2) {
    return (
      <EmptyState icon={<ListOrdered className="size-4" />} title="Collecting rate history">
        The signed relays record a quote every minute while the server's keeper is running.
      </EmptyState>
    );
  }
  const targetNum = target ? Number(target) / Number(RATE_SCALE) : null;
  const values = points.flatMap((p) => [p.relay_a, p.relay_b]).filter((v): v is number => v !== undefined);
  const lo = Math.min(...values, targetNum ?? Infinity);
  const hi = Math.max(...values, targetNum ?? -Infinity);
  const pad = Math.max((hi - lo) * 0.25, 0.05);

  return (
    <div className="h-[260px]">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={c.grid} vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(t: number) => new Date(t * 1000).toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit" })}
            stroke={c.axis}
            tick={{ fontSize: 11, fontFamily: c.mono, fill: c.axis }}
            tickLine={false}
            axisLine={{ stroke: c.grid }}
          />
          <YAxis
            domain={[lo - pad, hi + pad]}
            tickFormatter={(v: number) => v.toFixed(2)}
            stroke={c.axis}
            tick={{ fontSize: 11, fontFamily: c.mono, fill: c.axis }}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <Tooltip
            contentStyle={{ background: c.surface, border: `1px solid ${c.line}`, borderRadius: 8, fontSize: 12, color: c.fg }}
            labelStyle={{ color: c.fg2 }}
            itemStyle={{ color: c.fg, fontFamily: c.mono }}
            cursor={{ stroke: c.line }}
            labelFormatter={(t) => new Date(Number(t) * 1000).toLocaleString("en-PH")}
            formatter={(v, name) => [`₱${Number(v).toFixed(4)}`, name === "relay_a" ? "Relay A (ECB)" : "Relay B (open.er-api)"]}
          />
          <Legend
            formatter={(name) => (name === "relay_a" ? "Relay A · ECB reference" : "Relay B · open.er-api")}
            wrapperStyle={{ fontSize: 12, color: c.fg2 }}
          />
          {targetNum && (
            <ReferenceLine y={targetNum} stroke={c.target} strokeDasharray="4 4" label={{ value: `Target ₱${targetNum.toFixed(2)}`, fill: c.target, fontSize: 11, fontFamily: c.mono, position: "insideTopRight" }} />
          )}
          <Line type="stepAfter" dataKey="relay_a" stroke={c.fg} strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
          <Line type="stepAfter" dataKey="relay_b" stroke={c.brand} strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ----- How it works -----------------------------------------------------------

function HowItWorks() {
  const steps = [
    { n: 1, title: "Pick your rate", text: "Say how much to send and the peso rate you want." },
    { n: 2, title: "We wait and watch", text: "Your money stays locked. Two price sources check the rate all day." },
    { n: 3, title: "It drops into jars", text: "When your rate comes, the money splits into Groceries, School and more." },
  ];
  return (
    <ol className="mb-5 grid gap-px overflow-hidden rounded-[10px] border border-line bg-line sm:grid-cols-3">
      {steps.map((step) => (
        <li key={step.n} className="flex gap-3 bg-card px-5 py-4">
          <span className="num flex size-6 shrink-0 items-center justify-center rounded-full border border-amber/40 text-label text-amber">{step.n}</span>
          <div>
            <p className="text-card-title">{step.title}</p>
            <p className="text-cell text-fg-3">{step.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

// ----- Create order -----------------------------------------------------------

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

function CreateOrderForm({ midRate, onTarget }: { midRate: bigint | null; onTarget: (rate: bigint | null) => void }) {
  const { state, act, role, config, notify, canSign, mode, balance, household } = useApp();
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

  const targetRate = parseAmount(target, 7);
  const spreadBps = spread.trim() === "" ? NaN : Math.round(Number(spread) * 100);
  const amountUnits = parseAmount(amount);
  const splitTotal = jars.reduce((sum, jar) => sum + (Number(splits[jar.id]) || 0), 0);
  const effective = targetRate && Number.isFinite(spreadBps) ? applySpread(targetRate, spreadBps) : null;
  // Floor: the effective rate may slip at most 0.5% below the quoted effective target.
  const floor = effective ? (effective * 9_950n) / 10_000n : null;
  const netPhp = effective && amountUnits ? convertToPhp(amountUnits, effective) : null;

  useEffect(() => onTarget(targetRate), [targetRate, onTarget]);

  const sendByTime = new Date(sendBy).getTime();
  const sendByError = !Number.isFinite(sendByTime)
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
      await act(
        "create_order",
        {
          amount: amountUnits!.toString(),
          targetRate: targetRate!.toString(),
          partnerSpreadBps: spreadBps,
          minEffectiveRate: floor.toString(),
          splits: jars
            .filter((jar) => Number(splits[jar.id]) > 0)
            .map((jar) => ({ jarId: jar.id, bps: Number(splits[jar.id]) * 100 })),
          deadlineTs: Math.floor(new Date(sendBy).getTime() / 1000),
          fallback,
          attestationHash: attestation.hash,
        },
        `Locked. It sends when $1 reaches ₱${formatRate(targetRate!, 2)}`,
      );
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
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="How much to send (USDC)"
          hint={mode === "household" && balance !== null ? `You have $${formatUnits(balance)}` : undefined}
        >
          <div className="flex gap-2">
            <input className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            {mode === "household" && <AddMoneyButton variant="secondary" className="h-auto shrink-0" />}
          </div>
        </Field>
        <Field label="Send when $1 reaches (₱)" hint={midRate ? `Today $1 = ₱${formatRate(midRate, 2)}` : undefined}>
          <input className="field" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
        <Field label="Cash-out fee (%)" hint="What the cash-out partner keeps. Up to 10%.">
          <input className="field" inputMode="decimal" value={spread} onChange={(e) => setSpread(e.target.value)} />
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
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-lg border border-line bg-elevated p-4 text-[13px]">
        <div>
          <p className="text-fg-3">Your rate</p>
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
          <p className="text-fg-3" title="min_effective_rate, enforced by the contract">Lowest rate allowed</p>
          <p className="num mt-0.5 text-fg">{floor ? `₱${formatRate(floor)}` : "—"}</p>
        </div>
      </div>

      <fieldset>
        <legend className="label">Pour into jars (must total 100%)</legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(96px,1fr))] gap-3">
          {jars.map((jar) => (
            <label key={jar.id} className="flex flex-col items-center rounded-lg border border-line bg-canvas/40 px-3 pt-3 pb-3">
              <JarVessel fill={Math.min(100, Number(splits[jar.id]) || 0) / 100} tier={jar.tier} width={44} />
              <span className="mt-2 mb-2 text-label text-fg-2">{jarLabel(jar.kind)}</span>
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <DemoKeyBadge />
        <Button type="submit" variant="action" className="w-full sm:w-auto" busy={busy} disabled={!valid || !canSign}>
          Lock money &amp; wait for my rate
        </Button>
      </div>
    </form>
  );
}

// ----- Orders table -----------------------------------------------------------

function OrdersTable() {
  const { state, role, act, notify, refresh } = useApp();
  const now = useNow(1000);
  const [busy, setBusy] = useState<string | null>(null);
  const orders = state?.orders;

  const trigger = async (order: Order) => {
    setBusy(`t${order.id}`);
    try {
      const res = await api.triggerOrder(order.id);
      notify({ tone: "verified", title: `Order #${order.id}: ${res.outcome ?? "triggered"}`, href: res.url, detail: res.hash });
      await refresh(true);
    } catch (error) {
      notify({ tone: "blocked", title: `Order #${order.id} not triggered`, detail: errorText(error) });
    } finally {
      setBusy(null);
    }
  };

  if (!orders) return <div className="space-y-3 p-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>;
  if (orders.length === 0) {
    return (
      <EmptyState icon={<ListOrdered className="size-4" />} title="No orders yet">
        Create one above. It sends by itself when your rate is reached.
      </EmptyState>
    );
  }

  const actions = (order: Order) =>
    order.status === "Pending" && (
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" busy={busy === `t${order.id}`} disabled={busy !== null} onClick={() => trigger(order)} title="Anyone can do this; it only sends if the rate is really there">
          <Zap className="size-3.5" /> Check rate now
        </Button>
        {role === "ofw" && (
          <Button
            size="sm"
            variant="danger"
            busy={busy === `c${order.id}`}
            disabled={busy !== null}
            onClick={async () => {
              setBusy(`c${order.id}`);
              await act("cancel_order", { orderId: order.id }, `Order #${order.id} cancelled. All money returned.`);
              setBusy(null);
            }}
          >
            <Ban className="size-3.5" /> Cancel &amp; refund
          </Button>
        )}
      </div>
    );
  const timeLeft = (order: Order) =>
    order.status === "Pending" ? (
      <span title={formatTime(order.deadlineTs)}>
        <span className="num">{formatCountdown(order.deadlineTs - now)}</span> left, then {order.fallback === "Refund" ? "refund" : "send anyway"}
      </span>
    ) : (
      <span className="num">{formatTime(order.deadlineTs)}</span>
    );

  return (
    <>
      {/* Phones: one card per order */}
      <ul className="divide-y divide-line md:hidden">
        {orders.map((order) => (
          <li key={order.id} className="space-y-3 px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="num text-card-title">{formatUsdc(order.amount)} USDC</p>
                <p className="text-cell text-fg-3">
                  Send at <span className="num text-fg-2">₱{formatRate(order.targetRate, 2)}</span> · <span className="num">#{order.id}</span>
                </p>
              </div>
              <Pill tone={STATUS_TONE[order.status]} dot>{STATUS_TEXT[order.status]}</Pill>
            </div>
            <p className="text-cell text-fg-2">
              {order.status === "Settled" ? (
                <>
                  Sent at <span className="num">₱{formatRate(order.settledRate, 2)}</span>, family got <span className="num">₱{formatRate(order.effectiveRate, 2)}</span> per $1
                </>
              ) : (
                timeLeft(order)
              )}
            </p>
            {actions(order)}
          </li>
        ))}
      </ul>

      {/* Larger screens: table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[760px] text-left text-cell">
          <thead className="text-label text-fg-3">
            <tr className="border-b border-line">
              {["Order", "Amount", "Send at", "Status", "Time", "Sent / after fee", "Proof", ""].map((h) => (
                <th key={h} className="px-4 py-3 font-medium whitespace-nowrap first:pl-6 last:pr-6">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => (
              <tr key={order.id} className="border-b border-line transition-colors last:border-0 hover:bg-elevated/50">
                <td className="num px-4 py-3.5 pl-6 whitespace-nowrap text-fg-2">#{order.id}</td>
                <td className="num px-4 py-3.5 whitespace-nowrap">{formatUsdc(order.amount)} USDC</td>
                <td className="num px-4 py-3.5 whitespace-nowrap">₱{formatRate(order.targetRate, 2)}</td>
                <td className="px-4 py-3.5 whitespace-nowrap"><Pill tone={STATUS_TONE[order.status]} dot>{STATUS_TEXT[order.status]}</Pill></td>
                <td className="px-4 py-3.5 whitespace-nowrap text-fg-2">{timeLeft(order)}</td>
                <td className="num px-4 py-3.5 whitespace-nowrap">
                  {order.status === "Settled" ? `₱${formatRate(order.settledRate, 2)} / ₱${formatRate(order.effectiveRate, 2)}` : <span className="text-fg-3">—</span>}
                </td>
                <td className="px-4 py-3.5 whitespace-nowrap">
                  {order.attestationHash ? <span className="mono text-fg-3" title={`Travel-Rule attestation SHA-256: ${order.attestationHash}`}>{order.attestationHash.slice(0, 10)}…</span> : "—"}
                </td>
                <td className="px-4 py-3.5 pr-6">{actions(order)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ----- Page ------------------------------------------------------------------------

export function Overview() {
  const { fx, state, config, canSign } = useApp();
  const [target, setTarget] = useState<bigint | null>(null);

  const relayRates = useMemo(() => (fx?.relays ?? []).filter((q) => !q.simulated).map((q) => BigInt(q.rate)), [fx]);
  const mid = median(relayRates) ?? (state?.lastAccepted ? BigInt(state.lastAccepted.rate) : null);
  const pending = state?.orders.filter((o) => o.status === "Pending") ?? [];
  const netPhp = mid ? pending.reduce((sum, o) => sum + convertToPhp(BigInt(o.amount), applySpread(mid, o.partnerSpreadBps)), 0n) : null;
  const lastTarget = pending[0] ? BigInt(pending[0].targetRate) : null;

  return (
    <>
      <PageHeader
        title="Overview"
        description="Send money home when the peso rate is good. Pick the rate you want; when it comes, the money drops into your family's jars by itself."
        action={
          config?.contracts.vault && (
            <a href={explorer.contract(state?.vault.id ?? config.contracts.vault.id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-fg-2 hover:text-fg">
              Vault on Stellar Expert <ArrowUpRight className="size-3.5" />
            </a>
          )
        }
      />

      <HowItWorks />

      <div className="grid gap-5 md:grid-cols-3">
        <Stat
          label="Today's rate · $1 ="
          loading={!fx}
          value={mid ? `₱${formatRate(mid)}` : "—"}
          sub={
            fx && (
              <span>
                Checked by <span className="num">{fx.relays.filter((q) => !q.simulated).length}</span> price sources
                {state?.lastAccepted && (
                  <>
                    {" · last used "}
                    <span className="num">₱{formatRate(state.lastAccepted.rate, 2)}</span>
                  </>
                )}
                {fx.demoMode !== "live" && <span className="text-pending"> · simulated {fx.demoMode}</span>}
              </span>
            )
          }
        />
        <Stat label="Waiting to send" loading={!state} value={pending.length} sub={pending.length ? `${formatUsdc(pending.reduce((s, o) => s + BigInt(o.amount), 0n))} USDC locked until the rate comes` : "Nothing waiting"} />
        <Stat label="Family would get" loading={!state || !fx} value={netPhp !== null ? `₱${formatFixed(netPhp)}` : "—"} sub="If everything waiting sent at today's rate, after fees" />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.35fr_1fr]">
        <Card
          className="order-2 xl:order-1"
          title="Peso rate, last 24 hours"
          action={<span className="text-caption text-fg-3" title="Reflector Testnet has no PHP feed yet">2 signed price sources</span>}
        >
          <RateChart target={target ?? lastTarget} />
        </Card>
        <Card title="Send money (padala)" className="order-1 xl:order-2">
          <CreateOrderForm midRate={mid} onTarget={setTarget} />
        </Card>
      </div>

      <Card title="Your orders" className="mt-5" padded={false} action={state && <span className="text-label text-fg-3"><span className="num">{state.orders.length}</span> total</span>}>
        <OrdersTable />
      </Card>

      {state?.orders.some((o) => o.status === "Settled") && (
        <p className="mt-3 text-xs text-fg-3">
          Settlement transactions are listed on the vault's contract page. <TxLink hash="" href={explorer.contract(state.vault.id)} label="Open vault events" />
        </p>
      )}
    </>
  );
}
