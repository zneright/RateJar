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
  formatUsdc,
  parseAmount,
  RATE_SCALE,
} from "../lib/format";
import { jarLabel } from "../lib/jars";
import { loadDefaultSplit, normalizeSplits } from "../lib/jarPlanner";
import { useApp, useNow } from "../lib/store";
import { explorer } from "../lib/explorer";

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
          <CartesianGrid stroke="#232B3A" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(t: number) => new Date(t * 1000).toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit" })}
            stroke="#667085"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: "#232B3A" }}
          />
          <YAxis
            domain={[lo - pad, hi + pad]}
            tickFormatter={(v: number) => v.toFixed(2)}
            stroke="#667085"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <Tooltip
            contentStyle={{ background: "#171D29", border: "1px solid #232B3A", borderRadius: 8, fontSize: 12 }}
            labelFormatter={(t) => new Date(Number(t) * 1000).toLocaleString("en-PH")}
            formatter={(v, name) => [`₱${Number(v).toFixed(4)}`, name === "relay_a" ? "Relay A (ECB)" : "Relay B (open.er-api)"]}
          />
          <Legend
            formatter={(name) => (name === "relay_a" ? "Relay A · ECB reference" : "Relay B · open.er-api")}
            wrapperStyle={{ fontSize: 12, color: "#9AA4B2" }}
          />
          {targetNum && (
            <ReferenceLine y={targetNum} stroke="#3B82F6" strokeDasharray="4 4" label={{ value: `Target ₱${targetNum.toFixed(2)}`, fill: "#3B82F6", fontSize: 11, position: "insideTopRight" }} />
          )}
          <Line type="stepAfter" dataKey="relay_a" stroke="#F3F5F8" strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
          <Line type="stepAfter" dataKey="relay_b" stroke="#9AA4B2" strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ----- Create order -----------------------------------------------------------

function CreateOrderForm({ midRate, onTarget }: { midRate: bigint | null; onTarget: (rate: bigint | null) => void }) {
  const { state, act, role, config, notify } = useApp();
  const jars = state?.jars ?? [];
  const [amount, setAmount] = useState("10");
  const [target, setTarget] = useState("");
  const [spread, setSpread] = useState("100");
  const [deadlineHours, setDeadlineHours] = useState("24");
  const [fallback, setFallback] = useState<"Refund" | "SendAtCurrent">("Refund");
  const [splits, setSplits] = useState<Record<number, string>>({});
  // Seed the split from the one chosen at jar setup, or share it evenly.
  const jarKey = jars.map((j) => j.id).join(",");
  useEffect(() => {
    if (jars.length === 0) return;
    const saved = loadDefaultSplit();
    const usable = saved && jars.every((j) => j.id in saved) && jars.reduce((t, j) => t + (saved[j.id] ?? 0), 0) === 100;
    const even = normalizeSplits(jars.map(() => 1));
    setSplits(Object.fromEntries(jars.map((j, i) => [j.id, String(usable ? saved![j.id] : even[i])])));
  }, [jarKey]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target && midRate) setTarget(formatRate(midRate, 2));
  }, [midRate, target]);

  const targetRate = parseAmount(target, 7);
  const spreadBps = Number(spread);
  const amountUnits = parseAmount(amount);
  const splitTotal = jars.reduce((sum, jar) => sum + (Number(splits[jar.id]) || 0), 0);
  const effective = targetRate && Number.isFinite(spreadBps) ? applySpread(targetRate, spreadBps) : null;
  // Floor: the effective rate may slip at most 0.5% below the quoted effective target.
  const floor = effective ? (effective * 9_950n) / 10_000n : null;
  const netPhp = effective && amountUnits ? convertToPhp(amountUnits, effective) : null;

  useEffect(() => onTarget(targetRate), [targetRate, onTarget]);

  const valid =
    amountUnits !== null && amountUnits > 0n && targetRate !== null && targetRate > 0n &&
    spreadBps >= 0 && spreadBps <= 1000 && splitTotal === 100 && Number(deadlineHours) > 0 && Number(deadlineHours) <= 24 * 90;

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
          deadlineTs: Math.floor(Date.now() / 1000 + Number(deadlineHours) * 3600),
          fallback,
          attestationHash: attestation.hash,
        },
        `Order armed at ₱${formatRate(targetRate!, 2)}`,
      );
    } catch (error) {
      notify({ tone: "blocked", title: "Could not create order", detail: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  if (role !== "ofw") {
    return <RoleNote>Only the OFW sender creates padala orders. Switch the role to <strong className="text-fg">OFW Sender</strong> to arm one.</RoleNote>;
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (USDC)">
          <input className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Target mid-market rate (₱ per $1)" hint={midRate ? `Live median ₱${formatRate(midRate)}` : undefined}>
          <input className="field" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
        <Field label="Partner spread (bps)" hint="Cash-out partner's margin, max 1,000 bps.">
          <input className="field" inputMode="numeric" value={spread} onChange={(e) => setSpread(e.target.value)} />
        </Field>
        <Field label="Deadline (hours)">
          <input className="field" inputMode="numeric" value={deadlineHours} onChange={(e) => setDeadlineHours(e.target.value)} />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-lg border border-line bg-elevated p-4 text-[13px]">
        <div>
          <p className="text-fg-3">Mid-market target</p>
          <p className="num mt-0.5 text-fg">{targetRate ? `₱${formatRate(targetRate)}` : "—"}</p>
        </div>
        <div>
          <p className="text-fg-3">Effective after spread</p>
          <p className="num mt-0.5 text-fg">{effective ? `₱${formatRate(effective)}` : "—"}</p>
        </div>
        <div>
          <p className="text-fg-3">Estimated net PHP</p>
          <p className="num mt-0.5 text-fg">{netPhp ? `₱${formatFixed(netPhp)}` : "—"}</p>
        </div>
        <div>
          <p className="text-fg-3">On-chain floor (min_effective_rate)</p>
          <p className="num mt-0.5 text-fg">{floor ? `₱${formatRate(floor)}` : "—"}</p>
        </div>
      </div>

      <fieldset>
        <legend className="label">Jar split (must total 100%)</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {jars.map((jar) => (
            <label key={jar.id} className="block">
              <span className="mb-1 block text-xs text-fg-3">{jarLabel(jar.kind)}</span>
              <div className="relative">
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
        <p className={`num mt-2 text-xs ${splitTotal === 100 ? "text-fg-3" : "text-blocked"}`}>Total {splitTotal}%</p>
      </fieldset>

      <fieldset>
        <legend className="label">If the target isn't reached by the deadline</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ["Refund", "Refund 100% to me"],
              ["SendAtCurrent", "Send at the current rate (floor still applies)"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] ${fallback === value ? "border-line-hover bg-elevated text-fg" : "border-line text-fg-2"}`}>
              <input type="radio" name="fallback" checked={fallback === value} onChange={() => setFallback(value)} className="accent-[#3B82F6]" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <DemoKeyBadge />
        <Button type="submit" variant="action" busy={busy} disabled={!valid || !config?.demoControls}>
          Lock funds &amp; arm order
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
      <EmptyState icon={<ListOrdered className="size-4" />} title="No padala orders yet">
        Arm an order above. It settles automatically when the guarded USD/PHP rate reaches the target.
      </EmptyState>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-[13px]">
        <thead className="text-xs text-fg-3">
          <tr className="border-b border-line">
            {["Order", "Amount", "Target", "Status", "Deadline", "Settled (mid / effective)", "Attestation", ""].map((h) => (
              <th key={h} className="px-6 py-3 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id} className="border-b border-line last:border-0">
              <td className="num px-6 py-3.5 text-fg-2">#{order.id}</td>
              <td className="num px-6 py-3.5">{formatUsdc(order.amount)} USDC</td>
              <td className="num px-6 py-3.5">₱{formatRate(order.targetRate, 2)}</td>
              <td className="px-6 py-3.5"><Pill tone={STATUS_TONE[order.status]} dot>{order.status}</Pill></td>
              <td className="num px-6 py-3.5 text-fg-2">
                {order.status === "Pending" ? (
                  <span title={formatTime(order.deadlineTs)}>{formatCountdown(order.deadlineTs - now)} · {order.fallback === "Refund" ? "refund" : "send"}</span>
                ) : (
                  formatTime(order.deadlineTs)
                )}
              </td>
              <td className="num px-6 py-3.5">
                {order.status === "Settled" ? `₱${formatRate(order.settledRate, 2)} / ₱${formatRate(order.effectiveRate, 2)}` : <span className="text-fg-3">—</span>}
              </td>
              <td className="px-6 py-3.5">
                {order.attestationHash ? <span className="mono text-fg-3" title={order.attestationHash}>{order.attestationHash.slice(0, 10)}…</span> : "—"}
              </td>
              <td className="px-6 py-3.5">
                {order.status === "Pending" && (
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" busy={busy === `t${order.id}`} disabled={busy !== null} onClick={() => trigger(order)} title="Permissionless: anyone may trigger a valid order">
                      <Zap className="size-3.5" /> Trigger
                    </Button>
                    {role === "ofw" && (
                      <Button
                        size="sm"
                        variant="danger"
                        busy={busy === `c${order.id}`}
                        disabled={busy !== null}
                        onClick={async () => {
                          setBusy(`c${order.id}`);
                          await act("cancel_order", { orderId: order.id }, `Order #${order.id} cancelled — 100% refunded`);
                          setBusy(null);
                        }}
                      >
                        <Ban className="size-3.5" /> Cancel &amp; refund
                      </Button>
                    )}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ----- Page ------------------------------------------------------------------------

export function Overview() {
  const { fx, state, config } = useApp();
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
        description="Lock USDC, set a target USD/PHP rate, and let the vault split it into your family's jars when the guarded rate gets there."
        action={
          config?.contracts.vault && (
            <a href={explorer.contract(config.contracts.vault.id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-fg-2 hover:text-fg">
              Vault on Stellar Expert <ArrowUpRight className="size-3.5" />
            </a>
          )
        }
      />

      <div className="grid gap-5 md:grid-cols-3">
        <Stat
          label="USD/PHP · dual-feed median"
          loading={!fx}
          value={mid ? `₱${formatRate(mid)}` : "—"}
          sub={
            fx && (
              <span className="num">
                {fx.relays.filter((q) => !q.simulated).length} signed relays
                {state?.lastAccepted && ` · on-chain ₱${formatRate(state.lastAccepted.rate, 2)}`}
                {fx.demoMode !== "live" && <span className="text-pending"> · simulated {fx.demoMode}</span>}
              </span>
            )
          }
        />
        <Stat label="Armed orders" loading={!state} value={pending.length} sub={pending.length ? `${formatUsdc(pending.reduce((s, o) => s + BigInt(o.amount), 0n))} USDC locked` : "Nothing locked"} />
        <Stat label="Est. net PHP after spread" loading={!state || !fx} value={netPhp !== null ? `₱${formatFixed(netPhp)}` : "—"} sub="Armed orders at today's median" />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.35fr_1fr]">
        <Card
          title="USD/PHP — signed relay quotes (24h)"
          action={<span className="text-xs text-fg-3">Reflector Testnet has no PHP feed yet</span>}
        >
          <RateChart target={target ?? lastTarget} />
        </Card>
        <Card title="Create padala order">
          <CreateOrderForm midRate={mid} onTarget={setTarget} />
        </Card>
      </div>

      <Card title="Orders" className="mt-5" padded={false} action={state && <span className="num text-xs text-fg-3">{state.orders.length} total</span>}>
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
