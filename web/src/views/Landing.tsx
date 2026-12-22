// Public product page at "/". It has one job: make a sender (or a judge)
// understand RateJar within five seconds, then get them into the app.
//
// The hero is the product itself in miniature: today's live USD/PHP rate from
// the two signed feeds, a target the visitor drags, what the family would get
// at that rate versus today, and how it pours into the jars. Everything else
// on the page stays quiet so that moment carries it.

import { ArrowRight, Check, FlaskConical } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { BrandLockup } from "../components/BrandMark";
import { JarVessel } from "../components/JarVessel";
import { Button, Pill } from "../components/ui";
import { Link, navigate, ROUTES } from "../lib/router";
import { useApp } from "../lib/store";
import { ThemeToggle } from "../lib/theme";
import { LoginButton } from "./Welcome";

// three.js loads in its own chunk, only on this page.
const Jars3D = lazy(() => import("../components/Jars3D"));

const RATE_SCALE = 1e7; // the oracle's 7-decimal fixed point
const EXAMPLE_RATE = 58; // shown, and labelled, only while the live rate loads

const JARS = [
  { label: "Groceries", share: 40, tier: "Everyday" as const },
  { label: "School", share: 30, tier: "Locked" as const },
  { label: "Bills", share: 20, tier: "Everyday" as const },
  { label: "Emergency", share: 10, tier: "Emergency" as const },
];

const peso = new Intl.NumberFormat("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pesoRound = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 0 });

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#safety", label: "Safety" },
  { href: "#family", label: "For families" },
];

function useOpenApp() {
  const { mode, enterDemo } = useApp();
  return {
    signedIn: mode !== "landing",
    open: () => navigate(ROUTES.overview),
    demo: () => {
      enterDemo();
      navigate(ROUTES.overview);
    },
  };
}

function TopNav() {
  const { signedIn, open } = useOpenApp();
  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-canvas/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1180px] items-center gap-6 px-4 sm:px-6">
        <Link to={ROUTES.landing} aria-label="RateJar home" className="rounded-md">
          <BrandLockup size={26} />
        </Link>
        <nav aria-label="Sections" className="hidden items-center gap-1 md:flex">
          {NAV.map((item) => (
            <a key={item.href} href={item.href} className="rounded-md px-3 py-1.5 text-cell font-medium text-fg-2 transition-colors hover:bg-elevated hover:text-fg">
              {item.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle />
          {!signedIn && (
            <span className="hidden sm:block">
              <LoginButton>Log in</LoginButton>
            </span>
          )}
          <Button variant="primary" onClick={open}>
            {signedIn ? "Open my jars" : "Open the app"}
          </Button>
        </div>
      </div>
    </header>
  );
}

// ----- Hero: the rate planner ---------------------------------------------------------

function RatePlanner() {
  const { fx } = useApp();
  const live = fx?.offChainMedian ? Number(fx.offChainMedian.rate) / RATE_SCALE : null;
  const today = live ?? EXAMPLE_RATE;
  const [amount, setAmount] = useState("200");
  const [lift, setLift] = useState(0.5); // target above today's rate, in pesos

  const target = Math.round((today + lift) * 20) / 20;
  const dollars = Math.max(0, Math.min(10_000, Number(amount) || 0));
  const atTarget = dollars * target;
  const atToday = dollars * today;
  const gain = atTarget - atToday;
  const reached = today >= target;
  const biggest = Math.max(...JARS.map((j) => j.share));
  const sent = reached ? atToday : atTarget;
  // Bigger padala, fuller jars: levels follow the split and grow with the amount.
  const volume = dollars > 0 ? Math.min(1, 0.3 + dollars / 900) : 0;
  const jars3d = useMemo(
    () => JARS.map((j) => ({ label: j.label, tier: j.tier, fill: (j.share / biggest) * 0.9 * volume })),
    [biggest, volume],
  );
  const flatJars = (
    <div className="flex h-[250px] items-end justify-around px-6 pt-20 pb-3 sm:h-[270px]">
      {jars3d.map((j) => (
        <JarVessel key={j.label} fill={j.fill} tier={j.tier} width={56} />
      ))}
    </div>
  );

  const rail = useMemo(() => {
    const lo = today - 1.5;
    const hi = today + 2.5;
    const pos = (v: number) => `${((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * 100}%`;
    return { lo, hi, today: pos(today), target: pos(target) };
  }, [today, target]);

  return (
    <div className="card overflow-hidden shadow-float">
      <div className="relative border-b border-line">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-4 px-5 pt-4 sm:px-6">
          <div>
            <p className="text-label text-fg-2">Today, $1 gets</p>
            <p className="num mt-1 text-[30px] leading-9 font-medium text-fg">₱{peso.format(today)}</p>
          </div>
          {live ? (
            <Pill tone="verified" dot>
              Live rate
            </Pill>
          ) : (
            <Pill tone="neutral">Example rate</Pill>
          )}
        </div>
        <Suspense fallback={flatJars}>
          <Jars3D jars={jars3d} pouring={dollars > 0} fallback={flatJars} className="h-[250px] sm:h-[270px]" />
        </Suspense>
        <div className="grid grid-cols-4 gap-2 px-3 pb-4 sm:px-5">
          {JARS.map((jar) => (
            <div key={jar.label} className="flex min-w-0 flex-col items-center">
              <span className="text-caption font-medium text-fg-2">{jar.label}</span>
              <span className="num truncate text-cell font-medium text-fg">₱{pesoRound.format((sent * jar.share) / 100)}</span>
              <span className="num text-caption text-fg-3">{jar.share}%</span>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-5 px-5 py-5 sm:px-6">
        <div className="grid grid-cols-[1fr_auto] items-end gap-4">
          <label className="block">
            <span className="label">You send</span>
            <span className="relative block">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-3">$</span>
              <input
                className="field num pl-7"
                name="amount"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
                aria-describedby="planner-result"
              />
            </span>
          </label>
          <div className="pb-2 text-right">
            <p className="text-label text-fg-2">Send when $1 reaches</p>
            <p className="num mt-1 text-[20px] leading-6 font-medium text-amber">₱{peso.format(target)}</p>
          </div>
        </div>

        <div>
          <div className="relative h-8">
            <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
            <div className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-amber/60" style={{ left: rail.today, right: `calc(100% - ${rail.target})` }} />
            <span className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-fg" style={{ left: rail.today }} title="Today" />
            <input
              type="range"
              min={-1.5}
              max={2.5}
              step={0.05}
              value={lift}
              onChange={(e) => setLift(Number(e.target.value))}
              aria-label="Target rate"
              aria-valuetext={`₱${peso.format(target)} per dollar`}
              className="rj-range absolute inset-0 w-full"
            />
          </div>
          <div className="num mt-1 flex justify-between text-caption text-fg-3">
            <span>₱{peso.format(rail.lo)}</span>
            <span>₱{peso.format(rail.hi)}</span>
          </div>
        </div>

        <div id="planner-result" aria-live="polite" className="rounded-lg border border-line bg-elevated px-4 py-3">
          <p className="text-cell text-fg-2">
            {reached ? "Your rate is already here, so it would send now." : (
              <>
                RateJar waits for <span className="num text-fg">₱{peso.format(target - today)}</span> more per dollar, then sends.
              </>
            )}
          </p>
          <p className="mt-1 text-body text-fg">
            Your family gets <span className="num font-medium">₱{peso.format(reached ? atToday : atTarget)}</span>
            {!reached && gain >= 1 && (
              <>
                {", "}
                <span className="num font-medium text-verified">₱{pesoRound.format(gain)}</span> more than sending today.
              </>
            )}
          </p>
        </div>

      </div>
      {!live && <p className="border-t border-line px-6 py-2.5 text-caption text-fg-3">Loading the live rate. Showing ₱{EXAMPLE_RATE} as an example.</p>}
    </div>
  );
}

function Hero() {
  const { signedIn, open, demo } = useOpenApp();
  return (
    <section className="mx-auto grid max-w-[1180px] items-center gap-12 px-4 pt-10 pb-20 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:pt-20 lg:pb-28">
      <div>
        <Pill tone="pending" dot>
          Running on Stellar Testnet
        </Pill>
        <h1 className="mt-6 text-[40px] leading-[44px] font-semibold tracking-[-0.032em] text-fg sm:text-display">
          Send home when the peso is worth more.
        </h1>
        <p className="mt-5 max-w-[34rem] text-lead text-fg-2">
          For overseas Filipino workers: lock your dollars, pick the peso rate you want, and RateJar sends them home as pesos the moment $1 reaches it, into named jars your family can cash out to GCash or the bank.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          {signedIn ? (
            <Button variant="action" onClick={open}>
              Open my jars <ArrowRight className="size-4" aria-hidden />
            </Button>
          ) : (
            <>
              <Button variant="action" onClick={demo}>
                Try the demo family <ArrowRight className="size-4" aria-hidden />
              </Button>
              <LoginButton>Create my account</LoginButton>
            </>
          )}
        </div>
        <ul className="mt-8 grid max-w-[34rem] gap-2.5 text-cell text-fg-2 sm:grid-cols-2">
          {["Cancel any time for a full refund", "A price glitch can't send your money", "Each person has their own login", "Receipts stay private"].map((line) => (
            <li key={line} className="flex items-center gap-2">
              <Check className="size-4 shrink-0 text-verified" aria-hidden />
              {line}
            </li>
          ))}
        </ul>
      </div>
      <RatePlanner />
    </section>
  );
}

// ----- How it works -------------------------------------------------------------------

const STEPS = [
  {
    title: "Lock dollars and pick your rate",
    text: "Say “send when $1 reaches ₱65.” Add a deadline: if the rate never comes, get a refund or send anyway. You choose.",
  },
  {
    title: "RateJar watches the rate for you",
    text: "Two independent price feeds are signed and checked together on-chain. When they agree that your rate is here, it sends.",
  },
  {
    title: "Pesos land in your family's jars",
    text: "The dollars become pesos at the checked rate and split by your percentages. Each jar goes to one person, who claims those pesos whenever they need them, even if the rate drops later.",
  },
  {
    title: "Family cashes out",
    text: "Claimed pesos go to GCash, Maya or a bank account in a couple of taps. On Testnet the hand-off is a real Stellar payment; the payout itself is simulated.",
  },
];

function HowItWorks() {
  return (
    <section id="how" className="border-y border-line bg-card">
      <div className="mx-auto max-w-[1180px] px-4 py-20 sm:px-6">
        <h2 className="max-w-[30rem] text-headline text-fg">Four steps, and the waiting is RateJar's job.</h2>
        <ol className="mt-12 grid gap-10 sm:grid-cols-2 lg:grid-cols-4 md:gap-8">
          {STEPS.map((step, i) => (
            <li key={step.title} className="relative" data-reveal style={{ "--reveal-delay": `${i * 120}ms` } as CSSProperties}>
              <div className="flex items-center gap-3">
                <span className="num flex size-8 shrink-0 items-center justify-center rounded-full border border-line-hover text-cell font-medium text-fg">{i + 1}</span>
                {i < STEPS.length - 1 && <span aria-hidden className="hidden h-px flex-1 bg-line lg:block" />}
              </div>
              <h3 className="mt-5 text-[17px] leading-6 font-semibold text-fg">{step.title}</h3>
              <p className="mt-2 max-w-[22rem] text-body text-fg-2">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ----- Safety -------------------------------------------------------------------------

const GUARANTEES: { title: string; text: string; spec: ReactNode }[] = [
  {
    title: "A guard that refuses bad prices",
    text: "Old prices, feeds that disagree, and sudden spikes are all refused. When in doubt, nothing moves.",
    spec: "2 sources, at most 2% apart, under 15 min old, jumps over 5% refused",
  },
  {
    title: "Every jar has its own address",
    text: "Money lands in a named jar for one person, not one big pot, so the sender can see where each peso went.",
    spec: "CAP-84 muxed W… address per jar",
  },
  {
    title: "Receipts locked on your phone",
    text: "Bills and receipts are encrypted before they leave the device. Only a fingerprint goes on-chain, so a changed file is caught.",
    spec: "AES-256-GCM in the browser, SHA-256 on-chain",
  },
  {
    title: "One-time family requests",
    text: "Family can ask to move money between jars for a real bill. The sender approves it once; it can't be replayed.",
    spec: "Single-use override, encrypted bill attached",
  },
  {
    title: "Sign in with your face or fingerprint",
    text: "No seed phrase to write down. Each person signs on their own phone; RateJar only pays the network fee.",
    spec: "Passkey smart account, sponsored fees",
  },
  {
    title: "Optional post-quantum payout lock",
    text: "Changing where a jar pays out can require a second, quantum-safe signature.",
    spec: "ML-DSA-65 (CAP-87)",
  },
];

function Safety() {
  return (
    <section id="safety" className="mx-auto max-w-[1180px] px-4 py-24 sm:px-6">
      <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <h2 className="text-headline text-fg">Built to say no to a bad rate.</h2>
          <p className="mt-4 max-w-[26rem] text-lead text-fg-2">
            Remittance money is rent and tuition. RateJar's contracts fail closed: if anything looks wrong, the money stays put and you can take it back.
          </p>
        </div>
        <dl className="divide-y divide-line border-y border-line">
          {GUARANTEES.map((g) => (
            <div key={g.title} data-reveal className="grid gap-2 py-6 sm:grid-cols-[1fr_1.1fr] sm:gap-8">
              <dt className="text-[16px] leading-6 font-semibold text-fg">{g.title}</dt>
              <dd>
                <p className="text-body text-fg-2">{g.text}</p>
                <p className="mono mt-2 text-caption text-fg-3">{g.spec}</p>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

// ----- For families ---------------------------------------------------------------------

const ROLES = [
  { role: "The sender abroad", text: "Locks dollars, sets the rate and the jar split, and answers requests from home." },
  { role: "Family at home", text: "Sees only their own jars, claims from them, uploads receipts and asks for a change when a bill comes up." },
  { role: "Trusted co-signers", text: "Two of them together can release emergency money fast, up to a monthly limit." },
];

function Families() {
  const { demo } = useOpenApp();
  const { setJudgeOpen } = useApp();
  return (
    <section id="family" className="border-t border-line bg-card">
      <div className="mx-auto max-w-[1180px] px-4 py-24 sm:px-6">
        <h2 className="max-w-[34rem] text-headline text-fg">One vault per family. Everyone signs in as themselves.</h2>
        <div className="mt-12 grid gap-8 md:grid-cols-3">
          {ROLES.map((r, i) => (
            <div key={r.role} data-reveal style={{ "--reveal-delay": `${i * 120}ms` } as CSSProperties} className="border-l-2 border-brand-bright pl-5">
              <h3 className="text-[16px] leading-6 font-semibold text-fg">{r.role}</h3>
              <p className="mt-2 text-body text-fg-2">{r.text}</p>
            </div>
          ))}
        </div>

        <div data-reveal className="mt-20 flex flex-col items-start justify-between gap-6 rounded-[var(--radius-card)] bg-brand px-6 py-8 sm:flex-row sm:items-center sm:px-10">
          <div>
            <p className="text-[22px] leading-7 font-semibold tracking-[-0.02em] text-[#F3F6F4]">See every claim proven on Testnet.</p>
            <p className="mt-1.5 max-w-[34rem] text-body text-[#BFD3CB]">
              The Judge Playground runs six live proofs: a target hit, a glitch blocked, a deadline, a spending limit, a tampered receipt, and a one-time override.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              demo();
              setJudgeOpen(true);
            }}
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-[#F3F6F4] px-4 text-sm font-medium text-[#0D1B16] transition-colors hover:bg-white focus-visible:outline-[#E08A2E] sm:h-[38px]"
          >
            <FlaskConical className="size-4" aria-hidden /> Open the Judge Playground
          </button>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  const { config } = useApp();
  return (
    <footer className="border-t border-line">
      <div className="mx-auto grid max-w-[1180px] gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1fr_1.4fr]">
        <div>
          <BrandLockup size={24} subtitle="Target-rate padala vault" />
          <p className="mt-4 max-w-[22rem] text-cell text-fg-3">Built on Stellar for Stellar Hacks: Full Orbit.</p>
        </div>
        <div className="space-y-2 text-cell text-fg-3">
          <p>
            Stellar Testnet only. Balances are test money with no real value
            {config?.tokenMode === "test" ? ": TUSDC is a RateJar test token, not Circle USDC." : "."} Jars hold TPHP, a
            RateJar test peso token: at settlement a simulated cash-out partner swaps the dollars for pesos at the
            locked rate.
          </p>
          <p>The second FX relay, the demo price spikes and the merchant invoices are simulated for Testnet, and they are labelled where they appear.</p>
          <p>Only hashes, jar numbers and amounts go on-chain. Names and receipts never do.</p>
        </div>
      </div>
    </footer>
  );
}

/** Sections tilt up into place (a short 3D reveal) the first time they scroll into view. */
function useReveal() {
  useEffect(() => {
    const items = document.querySelectorAll<HTMLElement>("[data-reveal]");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          (entry.target as HTMLElement).dataset.shown = "true";
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    items.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);
}

export function Landing() {
  useReveal();
  return (
    <div className="min-h-screen">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <TopNav />
      <main id="main">
        <Hero />
        <HowItWorks />
        <Safety />
        <Families />
      </main>
      <Footer />
    </div>
  );
}
