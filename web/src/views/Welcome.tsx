// Pages outside the app shell: the public landing page, first-run setup for a
// new account, and the /join/:token invite page.

import { ArrowRight, CheckCircle2, Fingerprint, Home, Send, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { BrandLockup } from "../components/BrandMark";
import { SignInDialog } from "../components/SignInDialog";
import { ROLE_NAME } from "../components/AccountChip";
import { Button, Field, Pill } from "../components/ui";
import { Loader } from "../components/SplashScreen";
import { api, errorText, type MemberRole } from "../lib/api";
import { fundAccount } from "../lib/fund";
import { formatUnits } from "../lib/format";
import { Link, navigate, ROUTES } from "../lib/router";
import { ThemeToggle } from "../lib/theme";
import { useApp } from "../lib/store";

/** Chrome for pages outside the app shell: onboarding, invites and the app gate. */
export function Frame({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-16 max-w-[1100px] items-center gap-3 px-4 sm:px-6">
        <Link to={ROUTES.landing} aria-label="RateJar home" className="rounded-md">
          <BrandLockup size={26} />
        </Link>
        <span className="ml-1 hidden sm:block">
          <Pill tone="pending" dot>
            Stellar Testnet
          </Pill>
        </span>
        <ThemeToggle className="ml-auto" />
      </header>
      <main className={`mx-auto px-4 pb-16 sm:px-6 ${wide ? "max-w-[1100px]" : "max-w-[560px]"}`}>{children}</main>
    </div>
  );
}

export function LoginButton({ className = "", children = "Log in", variant = "secondary" }: { className?: string; children?: ReactNode; variant?: "secondary" | "primary" | "ghost" }) {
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

// ----- /app with nobody signed in ---------------------------------------------------

/** The app's front door: try the shared demo family or use your own account. */
export function AppGate() {
  const { enterDemo } = useApp();
  return (
    <Frame>
      <div className="pt-10 sm:pt-16">
        <h1 className="text-headline">Open RateJar</h1>
        <p className="mt-2 text-body text-fg-2">Pick how you want to look around. Everything runs on Stellar Testnet with test money.</p>
        <div className="mt-8 grid gap-3">
          <button
            type="button"
            onClick={() => {
              enterDemo();
              navigate(ROUTES.overview);
            }}
            className="group card flex items-start gap-4 p-5 text-left transition-colors hover:border-line-hover"
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand text-[#F3F6F4]">
              <Users className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-card-title">Explore the demo family</span>
              <span className="mt-1 block text-cell text-fg-2">
                A shared family with jars, receipts and requests already in it. Switch between the sender, family member and co-signer.
              </span>
            </span>
            <ArrowRight className="mt-2.5 size-4 text-fg-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </button>
          <LoginCard />
        </div>
      </div>
    </Frame>
  );
}

function LoginCard() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="group card flex items-start gap-4 p-5 text-left transition-colors hover:border-line-hover">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-line bg-elevated text-fg-2">
          <Fingerprint className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-card-title">Use my own account</span>
          <span className="mt-1 block text-cell text-fg-2">Log in or create one with a passkey or a quick test account. You get your own family vault.</span>
        </span>
        <ArrowRight className="mt-2.5 size-4 text-fg-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </button>
      <SignInDialog open={open} onClose={() => setOpen(false)} />
    </>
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
                    navigate(ROUTES.jars);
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
            Signed in as <span className="mono">{account?.address.slice(0, 6)}…{account?.address.slice(-4)}</span>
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

function JoinStep({ n, done, title, children }: { n: number; done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4 px-6 py-5">
      {done ? (
        <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-verified" aria-label="Done" />
      ) : (
        <span className="num mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-line-hover text-caption font-medium text-fg-2">{n}</span>
      )}
      <div className="min-w-0 flex-1">
        <h2 className="text-card-title">{title}</h2>
        <div className="mt-2">{children}</div>
      </div>
    </li>
  );
}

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
      navigate(ROUTES.jars);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const open = invite?.state === "open";
  const named = Boolean(profile?.name);
  const signedIn = Boolean(account);

  return (
    <Frame>
      <div className="card mt-6 overflow-hidden">
        {!invite && !error && <Loader label="Opening invite…" />}
        {invite && (
          <>
            <div className="border-b border-line p-6">
              <Pill tone={open ? "action" : "blocked"}>{open ? "You're invited" : invite.state === "used" ? "Already used" : "Expired"}</Pill>
              <h1 className="mt-3 text-page-title">
                {invite.ownerName ?? "Someone"} invited you to {invite.householdName}
              </h1>
              <p className="mt-2 text-body text-fg-2">
                You'll join as a <strong className="text-fg">{ROLE_NAME[invite.role]}</strong>: you can {ROLE_JOB[invite.role]}.
              </p>
            </div>

            {open && (
              <ol className="divide-y divide-line">
                <JoinStep n={1} done={signedIn} title="Make your account">
                  {signedIn ? (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <p className="text-cell text-fg-2">
                        Signed in{profile?.name ? ` as ${profile.name}` : ""} on this device.
                      </p>
                      <LoginButton variant="ghost" className="-ml-2 h-8 px-2 text-cell">
                        Not you? Use a different account
                      </LoginButton>
                    </div>
                  ) : (
                    <>
                      <p className="text-cell text-fg-2">One tap, no password. Your account lives on this phone, so only you can act as you.</p>
                      <LoginButton variant="primary" className="mt-3">
                        <Fingerprint className="size-4" aria-hidden /> Create my account
                      </LoginButton>
                    </>
                  )}
                </JoinStep>
                <JoinStep n={2} done={signedIn && named} title="Tell the family your name">
                  {named ? (
                    <p className="text-cell text-fg-2">
                      They'll see you as <strong className="text-fg">{profile?.name}</strong>.
                    </p>
                  ) : (
                    <Field label="Your first name" hint="Shown to this family only. Never written on-chain.">
                      <input
                        className="field"
                        name="given-name"
                        autoComplete="given-name"
                        placeholder="e.g. Ana…"
                        maxLength={40}
                        value={name}
                        disabled={!signedIn}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </Field>
                  )}
                </JoinStep>
                <JoinStep n={3} done={false} title={`Join ${invite.householdName}`}>
                  <Button variant="action" busy={busy} disabled={!signedIn || !meLoaded || (!named && !name.trim())} onClick={join}>
                    Join {invite.householdName}
                  </Button>
                </JoinStep>
              </ol>
            )}

            {!open && <p className="p-6 text-cell text-fg-2">Ask them for a new link. Each invite works once and expires after 7 days.</p>}
          </>
        )}
        {error && <p className="m-6 rounded-lg border border-blocked/30 bg-blocked/10 px-3 py-2 text-cell text-blocked">{error}</p>}
      </div>
      <p className="mt-4 text-center text-caption text-fg-3">RateJar runs on Stellar Testnet with test money only.</p>
    </Frame>
  );
}
