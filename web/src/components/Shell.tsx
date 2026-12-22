// Application chrome: fixed 232px sidebar (bottom nav on mobile), top bar with
// Testnet pill, role switcher, account chip, Exit demo / Log out and Judge Playground trigger.

import { FrozenBanner } from "./VaultSafety";
import { TxOverlay } from "./TxOverlay";
import { FlaskConical, LayoutGrid, LogOut, PiggyBank, Receipt, ShieldCheck, X } from "lucide-react";
import { BrandLockup } from "./BrandMark";
import type { ReactNode } from "react";
import { formatAgo, formatRate } from "../lib/format";
import { Link, ROUTES, usePath } from "../lib/router";
import { ThemeToggle } from "../lib/theme";
import { ROLE_LABEL, useApp, type Role } from "../lib/store";
import { explorer } from "../lib/explorer";
import { Pill } from "./ui";
import { AccountChip } from "./AccountChip";
import { navigate } from "../lib/router";
import { JudgeDrawer } from "./JudgeDrawer";
import { FamilySwitcher } from "./Families";

const NAV = [
  { to: ROUTES.overview, label: "Overview", short: "Home", icon: LayoutGrid },
  { to: ROUTES.jars, label: "Family Jars", short: "Jars", icon: PiggyBank },
  { to: ROUTES.receipts, label: "Receipts", short: "Receipts", icon: Receipt },
  { to: ROUTES.overrides, label: "Requests", short: "Requests", icon: ShieldCheck },
] as const;

function NavItem({ to, label, short, icon: Icon, compact }: { to: string; label: string; short: string; icon: typeof LayoutGrid; compact?: boolean }) {
  const path = usePath();
  const active = path === to;
  if (compact) {
    return (
      <Link
        to={to}
        aria-current={active ? "page" : undefined}
        className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-caption font-medium transition-colors ${active ? "text-fg" : "text-fg-3 hover:text-fg-2"}`}
      >
        {active && <span className="absolute top-0 h-0.5 w-8 rounded-full bg-brand-bright" />}
        <Icon className={`size-5 ${active ? "text-brand-bright" : ""}`} />
        {short}
      </Link>
    );
  }
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className={`relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
        active ? "bg-elevated text-fg" : "text-fg-2 hover:bg-elevated/60 hover:text-fg"
      }`}
    >
      {active && <span aria-hidden className="absolute top-2 bottom-2 -left-3 w-0.5 rounded-full bg-brand-bright" />}
      <Icon className={`size-4 ${active ? "text-brand-bright" : ""}`} aria-hidden />
      {label}
    </Link>
  );
}

function Sidebar() {
  const { config, state, mode, household } = useApp();
  return (
    <aside className="fixed inset-y-0 left-0 hidden w-[232px] flex-col border-r border-line bg-card lg:flex">
      <div className="flex h-16 items-center gap-2.5 px-5">
        <Link to={ROUTES.landing} aria-label="RateJar home page" className="rounded-md">
          <BrandLockup subtitle="Target-rate padala vault" />
        </Link>
      </div>
      {mode === "household" && (
        <div className="px-3 pb-3">
          <FamilySwitcher />
        </div>
      )}
      <nav aria-label="App" className="flex flex-col gap-0.5 px-3 pt-2">
        {NAV.map((item) => (
          <NavItem key={item.to} {...item} />
        ))}
      </nav>
      <div className="mt-auto space-y-3 border-t border-line p-5 text-[12px] text-fg-3">
        {state?.lastAccepted && (
          <div>
            <p>Last guard-accepted rate</p>
            <p className="num mt-0.5 text-fg-2">
              ₱{formatRate(state.lastAccepted.rate)} · {formatAgo(state.lastAccepted.timestamp)}
            </p>
          </div>
        )}
        {mode === "household" && household ? (
          <a href={explorer.contract(household.vaultId)} target="_blank" rel="noreferrer" className="block hover:text-fg-2">
            Your family vault ↗
          </a>
        ) : (
          config?.contracts.vault && (
            <a href={explorer.contract(config.contracts.vault.id)} target="_blank" rel="noreferrer" className="block hover:text-fg-2">
              Demo vault contract ↗
            </a>
          )
        )}
        {config?.tokenMode === "test" && (
          <p className="leading-relaxed">Funds are TUSDC, a RateJar Testnet token (not Circle USDC). Jars hold TPHP, a test peso token from a simulated cash-out partner.</p>
        )}
      </div>
    </aside>
  );
}

function RoleSwitcher() {
  const { role, setRole } = useApp();
  return (
    <div role="radiogroup" aria-label="Role" className="flex h-10 w-full items-center rounded-lg border border-line bg-card p-0.5 lg:h-8 lg:w-auto">
      {(Object.keys(ROLE_LABEL) as Role[]).map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={role === value}
          onClick={() => setRole(value)}
          className={`h-full flex-1 rounded-md px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors lg:flex-none lg:text-[12px] xl:px-3 ${
            role === value ? "bg-elevated text-fg" : "text-fg-3 hover:text-fg-2"
          }`}
        >
          {ROLE_LABEL[value]}
        </button>
      ))}
    </div>
  );
}

/** Always-visible way out: "Exit demo" in the demo family, "Log out" when signed in. */
function ExitButton() {
  const { mode, account, leaveDemo, signOut } = useApp();
  const demo = mode === "demo";
  if (!demo && !account) return null;
  const label = demo ? (account ? "Back to my family" : "Exit demo") : "Log out";
  return (
    <button
      type="button"
      onClick={async () => {
        if (demo) {
          leaveDemo();
          navigate(account ? ROUTES.overview : ROUTES.landing);
        } else {
          await signOut();
          navigate(ROUTES.landing);
        }
      }}
      aria-label={label}
      title={label}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12px] font-medium whitespace-nowrap text-fg-2 transition-colors hover:border-blocked/40 hover:bg-blocked/5 hover:text-blocked lg:h-8 xl:px-3"
    >
      <LogOut className="size-4 xl:size-3.5" aria-hidden />
      <span className="sm:hidden">{demo ? "Exit" : "Log out"}</span>
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function TopBar() {
  const { setJudgeOpen, mode } = useApp();
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-canvas/95 px-4 backdrop-blur sm:px-6">
      <Link to={ROUTES.landing} aria-label="RateJar home page" className="flex items-center gap-2 rounded-md lg:hidden">
        <BrandLockup size={24} />
      </Link>
      <span className="hidden sm:block">
        <Pill tone="pending" dot>
          Stellar Testnet
        </Pill>
      </span>
      <div className="ml-auto flex items-center gap-2">
        {mode === "demo" ? (
          <>
            <span className="hidden sm:block">
              <Pill tone="pending">Demo family</Pill>
            </span>
            <div className="hidden lg:block">
              <RoleSwitcher />
            </div>
          </>
        ) : (
          <AccountChip />
        )}
        <ThemeToggle />
        <ExitButton />
        <button
          type="button"
          onClick={() => setJudgeOpen(true)}
          aria-label="Judge Playground"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12px] font-medium whitespace-nowrap text-fg-2 transition-colors hover:border-line-hover hover:bg-elevated hover:text-fg lg:h-8 xl:px-3"
        >
          <FlaskConical className="size-4 xl:size-3.5" aria-hidden />
          <span className="hidden xl:inline">Judge Playground</span>
        </button>
      </div>
    </header>
  );
}

function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-20 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2 lg:bottom-4">
      {toasts.map((toast) => (
        <div key={toast.id} role="status" className="card pointer-events-auto p-4 shadow-float">
          <div className="flex items-start gap-3">
            <span
              className={`mt-1.5 size-2 shrink-0 rounded-full ${
                toast.tone === "verified" ? "bg-verified" : toast.tone === "blocked" ? "bg-blocked" : "bg-pending"
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{toast.title}</p>
              {toast.detail && !/^[0-9a-f]{64}$/i.test(toast.detail) && <p className="mt-1 text-[13px] break-words text-fg-2">{toast.detail}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {toast.href && (
                  <a href={toast.href} target="_blank" rel="noreferrer" className="text-[13px] text-action hover:underline">
                    View receipt ↗
                  </a>
                )}
                {toast.demoSigner && (
                  <span className="text-[11px] text-pending">Signed with Demo Testnet Key</span>
                )}
              </div>
            </div>
            <button type="button" onClick={() => dismiss(toast.id)} aria-label="Dismiss" className="text-fg-3 hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

const ROLE_HINT: Record<Role, string> = {
  ofw: "you send money, fill jars and answer requests.",
  family: "you spend from jars, upload receipts and ask for changes.",
  cosigner: "with the other co-signer, you can OK urgent moves from the Emergency jar.",
};

/** Says who you are acting as, in plain words. Holds the role switcher on phones (demo only). */
function RoleHint() {
  const { role, mode, household, profile, leaveDemo, account } = useApp();
  if (mode === "household") {
    return (
      <div className="border-b border-line bg-card/60 px-4 py-2.5 sm:px-6">
        <FamilySwitcher className="mb-2.5 lg:hidden" />
        <p className="text-cell text-fg-3">
          {profile?.name ? `${profile.name}, you're` : "You're"} the <span className="font-medium text-fg-2">{ROLE_LABEL[role]}</span> in{" "}
          <span className="font-medium text-fg-2">{household?.name}</span>: {ROLE_HINT[role]}
        </p>
      </div>
    );
  }
  return (
    <div className="border-b border-pending/25 bg-pending/5 px-4 py-2.5 sm:px-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-cell text-fg-2">
          <span className="font-medium text-pending">Demo family.</span> Shared by everyone; actions are signed with Demo Testnet Keys.
        </p>
        <button
          type="button"
          className="text-cell font-medium text-fg hover:underline"
          onClick={() => {
            leaveDemo();
            navigate(account ? ROUTES.overview : ROUTES.landing);
          }}
        >
          {account ? "Back to my family" : "Make my own family →"}
        </button>
      </div>
      <div className="mb-2 lg:hidden">
        <RoleSwitcher />
      </div>
      <p className="text-cell text-fg-3">
        Viewing as <span className="font-medium text-fg-2">{ROLE_LABEL[role]}</span>: {ROLE_HINT[role]}
      </p>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { stateError, config, mode } = useApp();
  return (
    <div className="min-h-screen">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Sidebar />
      <div className="lg:pl-[232px]">
        <TopBar />
        <RoleHint />
        {mode === "demo" && config && !config.demoControls && (
          <div className="border-b border-line bg-card px-6 py-2.5 text-[13px] text-fg-2">
            Read-only mode: demo signing is off on this server. Set <span className="mono">ENABLE_DEMO_CONTROLS=true</span> to act
            as each role with its Testnet key.
          </div>
        )}
        <FrozenBanner />
        {stateError && (
          <div className="border-b border-blocked/30 bg-blocked/10 px-6 py-2.5 text-[13px] text-blocked">
            Can't reach the RateJar API: {stateError}
          </div>
        )}
        <main id="main" className="mx-auto max-w-[1240px] px-4 py-6 pb-28 sm:px-6 lg:py-8 lg:pb-12">{children}</main>
      </div>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-canvas/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {NAV.map((item) => (
          <NavItem key={item.to} {...item} compact />
        ))}
      </nav>
      <Toasts />
      <TxOverlay />
      <JudgeDrawer />
    </div>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-page-title text-fg">{title}</h1>
        {description && <p className="mt-1.5 max-w-[46rem] text-body text-fg-2">{description}</p>}
      </div>
      {action}
    </div>
  );
}
