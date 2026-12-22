import { ArrowRight, ArrowUpRight, Ban, Clock, ListOrdered, Zap } from "lucide-react";
import { navigate, ROUTES } from "../lib/router";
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
  formatDay,
  formatRate,
  formatTime,
  formatFixed,
  formatUnits,
  formatUsd,
  parseAmount,
  RATE_SCALE,
} from "../lib/format";
import { jarLabel, jarMoney } from "../lib/jars";
import { JarVessel } from "../components/JarVessel";
import { AddMoneyButton } from "../components/AddMoney";
import { CashOutCard } from "../components/CashOut";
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
            formatter={(v, name) => [`₱${Number(v).toFixed(2)}`, name === "relay_a" ? "ECB reference rate" : "Market rate"]}
          />
          <Legend
            formatter={(name) => (name === "relay_a" ? "ECB reference rate" : "Market rate")}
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

/**
 * The part of an order's split that lands in the jars this person can see:
 * all of it for the sender, only their own jars for a family member.
 */
function visibleBps(order: Order, jarIds: Set<number>): number {
  return order.splits.filter((s) => jarIds.has(s.jarId)).reduce((sum, s) => sum + s.bps, 0);
}

function OrdersTable() {
  const { state, role, act, notify, refresh, memberView } = useApp();
  const myJars = new Set((state?.jars ?? []).map((j) => j.id));
  const money = jarMoney(state);
  /** What landed in the jars this person sees, formatted: pesos, or USDC on a pre-peso vault. */
  const got = (order: Order): string | null => {
    if (order.status !== "Settled") return null;
    const total = BigInt(order.pesoAmount ?? order.amount);
    return money.format(memberView ? (total * BigInt(visibleBps(order, myJars))) / 10_000n : total);
  };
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
      <EmptyState icon={<ListOrdered className="size-4" />} title="No padala yet">
        Your first padala will show here. Send one from Family Jars.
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
                {memberView ? (
                  <p className="num text-card-title">{got(order) ?? "On its way"}</p>
                ) : (
                  <p className="num text-card-title">
                    {formatUsd(order.amount)}
                    {order.status === "Settled" && order.pesoAmount && <span className="text-fg-2"> → ₱{formatFixed(order.pesoAmount)}</span>}
                  </p>
                )}
                <p className="text-cell text-fg-3">
                  <span className="num">{formatDay(order.createdTs)}</span>
                  {!memberView && (
                    <>
                      {" "}· target <span className="num text-fg-2">₱{formatRate(order.targetRate)}</span>
                    </>
                  )}
                </p>
              </div>
              <Pill tone={STATUS_TONE[order.status]} dot>{STATUS_TEXT[order.status]}</Pill>
            </div>
            <p className="text-cell text-fg-2">
              {order.status === "Settled" ? (
                <>
                  Locked at <span className="num">₱{formatRate(order.effectiveRate)}</span> per $1 after the fee
                  {order.pesoAmount && <>, {memberView ? "in your jars" : "in your family's jars"}</>}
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
              {(memberView
                ? ["Date", "Status", "When", "Locked rate / you got", ""]
                : ["Date", "You sent", "Target", "Status", "When", "Locked rate / family got", "Receipt", ""]
              ).map((h) => (
                <th key={h} className="px-4 py-3 font-medium whitespace-nowrap first:pl-6 last:pr-6">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => (
              <tr key={order.id} className="border-b border-line transition-colors last:border-0 hover:bg-elevated/50">
                <td className="num px-4 py-3.5 pl-6 whitespace-nowrap text-fg-2" title={`Order #${order.id}`}>{formatDay(order.createdTs)}</td>
                {!memberView && <td className="num px-4 py-3.5 whitespace-nowrap">{formatUsd(order.amount)}</td>}
                {!memberView && <td className="num px-4 py-3.5 whitespace-nowrap">₱{formatRate(order.targetRate, 2)}</td>}
                <td className="px-4 py-3.5 whitespace-nowrap"><Pill tone={STATUS_TONE[order.status]} dot>{STATUS_TEXT[order.status]}</Pill></td>
                <td className="px-4 py-3.5 whitespace-nowrap text-fg-2">{timeLeft(order)}</td>
                <td className="num px-4 py-3.5 whitespace-nowrap">
                  {order.status === "Settled" ? (
                    <span title={`Market ₱${formatRate(order.settledRate, 2)}, after the partner fee ₱${formatRate(order.effectiveRate, 2)}`}>
                      ₱{formatRate(order.effectiveRate, 2)}
                      {(memberView || order.pesoAmount) && <span className="text-fg"> · {got(order)}</span>}
                    </span>
                  ) : (
                    <span className="text-fg-3">—</span>
                  )}
                </td>
                {!memberView && <td className="px-4 py-3.5 whitespace-nowrap">
                  {order.attestationHash ? <span className="mono text-fg-3" title={`Travel-Rule attestation SHA-256: ${order.attestationHash}`}>{order.attestationHash.slice(0, 10)}…</span> : "—"}
                </td>}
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
  const { fx, state, config, canSign, memberView } = useApp();

  const relayRates = useMemo(() => (fx?.relays ?? []).filter((q) => !q.simulated).map((q) => BigInt(q.rate)), [fx]);
  const mid = median(relayRates) ?? (state?.lastAccepted ? BigInt(state.lastAccepted.rate) : null);
  const pending = state?.orders.filter((o) => o.status === "Pending") ?? [];
  const myJars = new Set((state?.jars ?? []).map((j) => j.id));
  const netPhp = mid
    ? pending.reduce((sum, o) => {
        const whole = convertToPhp(BigInt(o.amount), applySpread(mid, o.partnerSpreadBps));
        return sum + (memberView ? (whole * BigInt(visibleBps(o, myJars))) / 10_000n : whole);
      }, 0n)
    : null;
  const lastTarget = pending[0] ? BigInt(pending[0].targetRate) : null;

  return (
    <>
      <PageHeader
        title="Overview"
        description="Today's peso rate, what's waiting to send, and every padala so far."
      />

      {/* The explainer is for first-timers: once something has been sent, it steps aside. */}
      {state && state.orders.length === 0 && <HowItWorks />}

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
        <Stat
          label={memberView ? "On its way to you" : "Waiting to send"}
          loading={!state}
          value={pending.length}
          sub={
            !pending.length
              ? "Nothing waiting"
              : memberView
                ? `padala waiting for the sender's rate`
                : `${formatUsd(pending.reduce((s, o) => s + BigInt(o.amount), 0n))} locked until the rate comes`
          }
        />
        <Stat
          label={memberView ? "You would get" : "Family would get"}
          loading={!state || !fx}
          value={netPhp !== null ? `₱${formatFixed(netPhp)}` : "—"}
          sub={memberView ? "Into your jars, if it sent at today's rate" : "If everything waiting sent at today's rate, after fees"}
        />
      </div>

      <div className="mt-5 empty:hidden">
        <CashOutCard />
      </div>

      <div className={`mt-5 grid gap-5 ${memberView ? "" : "xl:grid-cols-[1.35fr_1fr]"}`}>
        <Card
          className="order-2 xl:order-1"
          title="Peso rate, last 24 hours"
          action={<span className="text-caption text-fg-3" title="Two independent rate feeds, each signed; Reflector Testnet has no PHP feed yet">Checked by 2 sources</span>}
        >
          <RateChart target={lastTarget} />
        </Card>
        {!memberView && <Card title="Send money home" className="order-1 xl:order-2">
          <div className="space-y-4">
            <p className="text-body text-fg-2">
              A <em>padala</em> goes into your family's jars. Send it <strong className="text-fg">now</strong> at today's checked rate, or
              <strong className="text-fg"> lock it</strong> and let RateJar wait for a better one.
            </p>
            <ul className="space-y-2 text-cell text-fg-2">
              <li className="flex gap-2.5">
                <Zap className="mt-0.5 size-4 shrink-0 text-brand-bright" aria-hidden /> Send now: in the jars in about a minute.
              </li>
              <li className="flex gap-2.5">
                <Clock className="mt-0.5 size-4 shrink-0 text-brand-bright" aria-hidden /> Wait for a good rate: sends by itself when $1 reaches your target.
              </li>
            </ul>
            <Button variant="action" className="w-full" onClick={() => navigate(`${ROUTES.jars}#send`)}>
              Send money <ArrowRight className="size-4" aria-hidden />
            </Button>
          </div>
        </Card>}
      </div>

      <Card title="Your padala history" className="mt-5" padded={false} action={state && <span className="text-label text-fg-3"><span className="num">{state.orders.length}</span> total</span>}>
        <OrdersTable />
      </Card>

      {state && config?.contracts.vault && (
        <p className="mt-3 text-xs text-fg-3">
          Every padala is recorded publicly on Stellar.{" "}
          <a href={explorer.contract(state.vault.id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-fg-2 hover:text-fg">
            See the full record <ArrowUpRight className="size-3" aria-hidden />
          </a>
        </p>
      )}
    </>
  );
}
