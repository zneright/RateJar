// Prints the live USD/PHP reference rate as PHP per USD scaled by 10^7,
// the median of two independent public FX APIs. Used to seed oracle_guard's
// max-jump anchor at deploy time.
const SOURCES = [
  ["frankfurter (ECB)", "https://api.frankfurter.app/latest?from=USD&to=PHP", (j) => j.rates.PHP],
  ["open.er-api.com", "https://open.er-api.com/v6/latest/USD", (j) => j.rates.PHP],
];

const rates = [];
for (const [name, url, pick] of SOURCES) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const rate = Number(pick(await res.json()));
    if (Number.isFinite(rate) && rate > 0) rates.push(rate);
    else console.error(`warning: ${name} returned no PHP rate`);
  } catch (err) {
    console.error(`warning: ${name} unavailable: ${err.message}`);
  }
}
if (rates.length === 0) {
  console.error("error: no live USD/PHP reference available");
  process.exit(1);
}
rates.sort((a, b) => a - b);
const median = rates.length % 2 ? rates[(rates.length - 1) / 2] : (rates[0] + rates[1]) / 2;
process.stdout.write(String(Math.round(median * 1e7)));
