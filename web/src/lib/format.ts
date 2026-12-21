// Formatting for token amounts (7 decimals), FX rates (x 10^7) and time.
// Amounts and rates travel as integer strings and are handled as bigint, so
// nothing is rounded through floating point.

export const TOKEN_DECIMALS = 7;
export const UNIT = 10n ** BigInt(TOKEN_DECIMALS);
export const RATE_SCALE = 10_000_000n;

/** "12.5" -> 125000000n. Returns null for anything that is not a plain amount. */
export function parseAmount(input: string, decimals = TOKEN_DECIMALS): bigint | null {
  const value = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d*)?$/.test(value)) return null;
  const [whole = "0", frac = ""] = value.split(".");
  if (frac.length > decimals) return null;
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

function groupThousands(whole: bigint): string {
  return whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 125000000n -> "12.50" (at least `minFraction` decimals, trailing zeros trimmed beyond). */
export function formatUnits(value: bigint | string, minFraction = 2, decimals = TOKEN_DECIMALS): string {
  const v = typeof value === "string" ? BigInt(value) : value;
  const negative = v < 0n;
  const abs = negative ? -v : v;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  let frac = (abs % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  if (frac.length < minFraction) frac = frac.padEnd(minFraction, "0");
  return `${negative ? "-" : ""}${groupThousands(whole)}${frac ? `.${frac}` : ""}`;
}

export const formatUsdc = (value: bigint | string) => formatUnits(value, 2);

/** What the sender sees: dollars, to the cent. 100000000n -> "$10.00" (the token is USDC). */
export const formatUsd = (value: bigint | string) => `$${formatFixed(value)}`;

/** Fixed decimals, truncated (never rounds a balance up). 3175524990n -> "317.55" */
export function formatFixed(value: bigint | string, fraction = 2, decimals = TOKEN_DECIMALS): string {
  const v = typeof value === "string" ? BigInt(value) : value;
  const step = 10n ** BigInt(decimals - fraction);
  return formatUnits((v / step) * step, fraction, decimals);
}

/** PHP per USD x 10^7 -> "64.15" (pass 4 for the exact relay figure) */
export function formatRate(value: bigint | string, fraction = 2): string {
  const v = typeof value === "string" ? BigInt(value) : value;
  const whole = v / RATE_SCALE;
  const frac = (v % RATE_SCALE).toString().padStart(7, "0").slice(0, fraction);
  return `${whole}.${frac}`;
}

/** Amount (7 dp) x rate (7 dp) -> PHP (7 dp). */
export function convertToPhp(amount: bigint, rate: bigint): bigint {
  return (amount * rate) / RATE_SCALE;
}

/** Mid-market rate less a partner spread. */
export function applySpread(rate: bigint, spreadBps: number): bigint {
  return (rate * BigInt(10_000 - spreadBps)) / 10_000n;
}

export function shortAddress(address: string, head = 4, tail = 4): string {
  return address.length <= head + tail + 1 ? address : `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export function shortHash(hash: string, size = 8): string {
  return hash.length <= size * 2 ? hash : `${hash.slice(0, size)}…${hash.slice(-size)}`;
}

const dateTime = new Intl.DateTimeFormat("en-PH", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatTime(unixSeconds: number): string {
  return dateTime.format(new Date(unixSeconds * 1000));
}

/** "47h 12m", "12m 03s", "expired" */
export function formatCountdown(secondsLeft: number): string {
  if (secondsLeft <= 0) return "expired";
  const h = Math.floor(secondsLeft / 3600);
  const m = Math.floor((secondsLeft % 3600) / 60);
  const s = Math.floor(secondsLeft % 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function formatAgo(unixSeconds: number, now = Date.now() / 1000): string {
  const delta = Math.max(0, Math.round(now - unixSeconds));
  if (delta < 60) return `${delta}s ago`;
  if (delta < 3600) return `${Math.floor(delta / 60)}m ago`;
  if (delta < 86_400) return `${Math.floor(delta / 3600)}h ago`;
  return `${Math.floor(delta / 86_400)}d ago`;
}

/** "Dec 21" (adds the year when it isn't this year). */
export function formatDay(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}
