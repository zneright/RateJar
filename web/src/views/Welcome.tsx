// Pages outside the app shell: the public landing page, first-run setup for a
// new account, and the /join/:token invite page.

import { ArrowRight, CheckCircle2, Clock3, Fingerprint, HandCoins, Home, Lock, Send, ShieldCheck, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { BrandLockup } from "../components/BrandMark";
import { JarVessel } from "../components/JarVessel";
import { SignInDialog } from "../components/SignInDialog";
import { ROLE_NAME } from "../components/AccountChip";
import { Button, Field, Pill } from "../components/ui";
import { api, errorText, type MemberRole } from "../lib/api";
import { fundAccount } from "../lib/fund";
import { formatRate, formatUnits } from "../lib/format";
import { navigate } from "../lib/router";
import { useApp } from "../lib/store";

function Frame({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { mode, account } = useApp();
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-16 max-w-[1100px] items-center gap-3 px-4 sm:px-6">
        <a href="/" onClick={(e) => (e.preventDefault(), navigate("/"))} aria-label="RateJar home">
          <BrandLockup size={26} />
        </a>
        <Pill tone="pending" dot className="ml-1 hidden sm:inline-flex">
          Stellar Testnet
        </Pill>
        {mode === "landing" && !account && <LoginButton className="ml-auto" />}
      </header>
      <main className={`mx-auto px-4 pb-16 sm:px-6 ${wide ? "max-w-[1100px]" : "max-w-[560px]"}`}>{children}</main>
    </div>
  );
}

function LoginButton({ className = "", children = "Log in", variant = "secondary" }: { className?: string; children?: ReactNode; variant?: "secondary" | "primary" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button className={className} variant={variant} onClick={() => setOpen(true)}>
        {children}
      </Button>
      <SignInDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

// ----- Landing -------------------------------------------------------------------

const STEPS = [
  { icon: Send, title: "Pick your rate", text: "Lock dollars and say “send when $1 reaches ₱58.” Change your mind? Cancel any time for a full refund." },
  { icon: Clock3, title: "RateJar watches", text: "Two price feeds are checked together. A strange spike or an old price is refused, so a glitch can't send your money." },
  { icon: HandCoins, title: "It lands in jars", text: "When your rate hits, the money splits into your family's jars: groceries, school, bills, emergencies." },
];

export function Landing() {
  const { fx, enterDemo } = useApp();
  const rate = fx?.offChainMedian?.rate;
  return (
    <Frame wide>
      <section className="grid items-center gap-10 pt-8 pb-14 lg:grid-cols-[1.2fr_1fr] lg:pt-16">
        <div>
          <p className="text-label text-amber">Padala that waits for a good rate</p>
          <h1 className="mt-3 text-[34px] leading-[40px] font-semibold tracking-tight sm:text-[44px] sm:leading-[52px]">
            Send home when the rate is right. Your family gets it in jars.
          </h1>
          <p className="mt-4 max-w-[520px] text-[15px] leading-6 text-fg-2">
            RateJar holds your dollars on Stellar until the peso rate you picked, then splits them into your family's budget jars. Each person
            has their own account and only sees what they need.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <LoginButton variant="primary">
              Create my account <ArrowRight className="size-4" />
            </LoginButton>
            <Button
              onClick={() => {
                enterDemo();
                navigate("/");
              }}
            >
              Explore the demo family
            </Button>
          </div>
          <p className="mt-4 text-caption text-fg-3">Testnet only: test money, no real value. No app to install.</p>
        </div>

        <div className="card p-6">
          <div className="flex items-baseline justify-between">
            <p className="text-label text-fg-3">Today's rate</p>
            <Pill tone="verified" dot>
              Live
            </Pill>
          </div>
          <p className="num mt-2 text-[36px] leading-[44px] font-semibold">{rate ? `₱${formatRate(rate, 2)}` : "—"}</p>
          <p className="text-cell text-fg-3">for $1 · median of two signed feeds</p>
          <div className="mt-6 flex items-end justify-between gap-2 border-t border-line pt-6">
            {[
              { label: "Groceries", fill: 0.62, tier: "Everyday" as const },
              { label: "School", fill: 0.8, tier: "Locked" as const },
              { label: "Bills", fill: 0.35, tier: "Everyday" as const },
              { label: "Emergency", fill: 0.5, tier: "Emergency" as const },
            ].map((j) => (
              <div key={j.label} className="flex flex-col items-center gap-2">
                <JarVessel fill={j.fill} tier={j.tier} width={54} />
                <span className="text-caption text-fg-3">{j.label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="grid gap-5 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <div key={s.title} className="card p-6">
            <div className="flex items-center gap-3">
              <span className="num flex size-7 items-center justify-center rounded-full border border-line text-caption text-fg-2">{i + 1}</span>
              <s.icon className="size-4 text-brand-bright" />
            </div>
            <h2 className="mt-4 text-card-title">{s.title}</h2>
            <p className="mt-1.5 text-cell text-fg-2">{s.text}</p>
          </div>
        ))}
      </section>

      <section className="mt-14 grid gap-5 md:grid-cols-3">
        {[
          { icon: Users, title: "Everyone has their own login", text: "The sender, family members and co-signers each sign in on their own phone. Nobody shares a password or key." },
          { icon: Lock, title: "You set the rules", text: "School money stays locked. Emergencies can be OK'd fast by two trusted family members, up to a monthly limit." },
          { icon: ShieldCheck, title: "Private receipts", text: "Receipts are encrypted on the phone. Only a fingerprint (hash) goes on-chain, so anyone can check a file wasn't changed." },
        ].map((f) => (
          <div key={f.title} className="flex gap-3">
            <f.icon className="mt-0.5 size-5 shrink-0 text-fg-3" />
            <div>
              <h3 className="text-card-title">{f.title}</h3>
              <p className="mt-1 text-cell text-fg-2">{f.text}</p>
            </div>
          </div>
        ))}
      </section>
    </Frame>
  );
}

// ----- First run: set up a new account -------------------------------------------------

export function Onboarding() {
  const { account, profile, balance, reloadMe, config, notify, signOut } = useApp();
  const [name, setName] = useState(profile?.name ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const named = Boolean(profile?.name);
  const funded = balance !== null && BigInt(balance) > 0n;

  const step = async (key: string, task: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Frame>
      <div className="pt-6">
        <h1 className="text-page-title">Welcome to RateJar</h1>
        <p className="mt-1 text-body text-fg-2">Three quick steps. You can change your name later.</p>

        <ol className="mt-6 space-y-4">
          <SetupStep n={1} done={named} title="What should your family call you?">
            {named ? (
              <p className="text-cell text-fg-2">
                Hi, <strong className="text-fg">{profile?.name}</strong>.
              </p>
            ) : (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void step("name", async () => {
                    await api.setName(name);
                    await reloadMe();
                  });
                }}
              >
                <input className="field" autoFocus placeholder="First name, e.g. Maria" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
                <Button type="submit" variant="primary" busy={busy === "name"} disabled={!name.trim()}>
                  Save
                </Button>
              </form>
            )}
            <p className="mt-2 text-caption text-fg-3">Only your household sees it. It is never written on-chain.</p>
          </SetupStep>

          {config?.tokenMode === "test" && (
            <SetupStep n={2} done={funded} title="Get free test money">
              {funded ? (
                <p className="text-cell text-fg-2">
                  You have <span className="num text-fg">{formatUnits(balance!)}</span> TUSDC to try things with.
                </p>
              ) : (
                <>
                  <p className="text-cell text-fg-2">100 TUSDC (Testnet dollars, no real value) so you can send a padala. Family members can skip this.</p>
                  <Button
                    className="mt-3"
                    size="sm"
                    variant="action"
                    busy={busy === "fund"}
                    disabled={!account || !named}
                    onClick={() =>
                      void step("fund", async () => {
                        const { url } = await fundAccount(account!, config);
                        notify({ tone: "verified", title: "Added 100 test TUSDC", href: url });
                        await reloadMe();
                      })
                    }
                  >
                    Get 100 TUSDC
                  </Button>
                </>
              )}
            </SetupStep>
          )}

          <SetupStep n={config?.tokenMode === "test" ? 3 : 2} done={false} title="Who are you in the family?">
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                disabled={!named || busy !== null}
                onClick={() =>
                  void step("household", async () => {
                    const created = await api.createHousehold(`${profile?.name ?? "My"}'s family`);
                    notify({ tone: "verified", title: "Your family vault is live on Testnet", href: created.deployUrl, detail: created.vaultId });
                    await reloadMe();
                    navigate("/jars");
                  })
                }
                className="rounded-lg border border-line p-4 text-left transition-colors hover:border-line-hover disabled:opacity-50"
              >
                <Send className="size-5 text-brand-bright" />
                <p className="mt-3 text-card-title">I send money home</p>
                <p className="mt-1 text-cell text-fg-2">Create your family's own vault, then add jars and invite family.</p>
                {busy === "household" && <p className="mt-2 text-caption text-pending">Deploying your vault on Testnet… (about 10 seconds)</p>}
              </button>
              <div className="rounded-lg border border-line p-4">
                <Home className="size-5 text-fg-3" />
                <p className="mt-3 text-card-title">I receive or help</p>
                <p className="mt-1 text-cell text-fg-2">Ask the family member abroad for an invite link and open it on this device. You'll join their household.</p>
              </div>
            </div>
          </SetupStep>
        </ol>

        {error && <p className="mt-4 rounded-lg border border-blocked/30 bg-blocked/10 px-3 py-2 text-cell text-blocked">{error}</p>}
        <div className="mt-8 flex items-center justify-between text-caption text-fg-3">
          <span>
            Signed in as <span className="num">{account?.address.slice(0, 6)}…{account?.address.slice(-4)}</span>
          </span>
          <button type="button" className="hover:text-fg-2" onClick={() => void signOut()}>
            Log out
          </button>
        </div>
      </div>
    </Frame>
  );
}

function SetupStep({ n, done, title, children }: { n: number; done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="card p-5">
      <div className="mb-3 flex items-center gap-3">
        {done ? (
          <CheckCircle2 className="size-6 text-verified" />
        ) : (
          <span className="num flex size-6 items-center justify-center rounded-full border border-line text-caption text-fg-2">{n}</span>
        )}
        <h2 className="text-card-title">{title}</h2>
      </div>
      <div className="pl-9">{children}</div>
    </li>
  );
}

// ----- /join/:token ------------------------------------------------------------------

type Invite = Awaited<ReturnType<typeof api.invite>>;

const ROLE_JOB: Record<MemberRole, string> = {
  ofw: "send money and set the rules",
  family: "spend from jars, upload receipts and ask for changes when something comes up",
  cosigner: "together with one other co-signer, OK urgent moves from the Emergency jar",
};

export function JoinPage({ token }: { token: string }) {
  const { account, profile, reloadMe, selectHousehold, notify, meLoaded } = useApp();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.invite(token).then(setInvite, (err) => setError(errorText(err)));
  }, [token]);

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!profile?.name && name.trim()) await api.setName(name);
      const { household } = await api.acceptInvite(token);
      selectHousehold(household.vaultId);
      await reloadMe();
      notify({ tone: "verified", title: `You joined ${household.name}` });
      navigate("/jars");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame>
      <div className="card mt-6 p-6">
        {!invite && !error && <p className="text-cell text-fg-3">Opening invite…</p>}
        {invite && (
          <>
            <Pill tone={invite.state === "open" ? "action" : "blocked"}>{invite.state === "open" ? "Invite" : invite.state === "used" ? "Already used" : "Expired"}</Pill>
            <h1 className="mt-3 text-page-title">
              {invite.ownerName ?? "Someone"} invited you to {invite.householdName}
            </h1>
            <p className="mt-2 text-body text-fg-2">
              You'll join as a <strong className="text-fg">{ROLE_NAME[invite.role]}</strong>: you can {ROLE_JOB[invite.role]}.
            </p>

            {invite.state === "open" && !account && (
              <div className="mt-6 space-y-3">
                <p className="text-cell text-fg-2">First, make your own account on this phone. It takes one tap.</p>
                <LoginButton variant="primary">
                  <Fingerprint className="size-4" /> Create account or log in
                </LoginButton>
              </div>
            )}

            {invite.state === "open" && account && meLoaded && (
              <div className="mt-6 space-y-4">
                {!profile?.name && (
                  <Field label="Your first name" hint="Shown to your household only. Never on-chain.">
                    <input className="field" placeholder="e.g. Ana" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                )}
                <Button variant="action" busy={busy} disabled={!profile?.name && !name.trim()} onClick={join}>
                  Join {invite.householdName}
                </Button>
              </div>
            )}

            {invite.state !== "open" && <p className="mt-4 text-cell text-fg-2">Ask them for a new link. Each invite works once and expires after 7 days.</p>}
          </>
        )}
        {error && <p className="mt-4 rounded-lg border border-blocked/30 bg-blocked/10 px-3 py-2 text-cell text-blocked">{error}</p>}
      </div>
      <p className="mt-4 text-center text-caption text-fg-3">RateJar runs on Stellar Testnet with test money only.</p>
    </Frame>
  );
}
