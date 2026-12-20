// Application chrome: fixed 232px sidebar (bottom nav on mobile), top bar with
// Testnet pill, role switcher, passkey wallet chip and Judge Playground trigger.

import { FlaskConical, LayoutGrid, PiggyBank, Receipt, ShieldCheck, Vault, X } from "lucide-react";
import type { ReactNode } from "react";
import { formatAgo, formatRate } from "../lib/format";
import { Link, usePath } from "../lib/router";
import { ROLE_LABEL, useApp, type Role } from "../lib/store";
import { explorer } from "../lib/explorer";
import { Pill } from "./ui";
import { WalletChip } from "./WalletChip";
import { JudgeDrawer } from "./JudgeDrawer";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutGrid },
  { to: "/jars", label: "Family Jars", icon: PiggyBank },
  { to: "/receipts", label: "Receipts", icon: Receipt },
  { to: "/overrides", label: "Overrides", icon: ShieldCheck },
] as const;

function NavItem({ to, label, icon: Icon, compact }: { to: string; label: string; icon: typeof LayoutGrid; compact?: boolean }) {
  const path = usePath();
  const active = path === to;
  if (compact) {
    return (
      <Link to={to} className={`flex flex-1 flex-col items-center gap-1 py-2 text-[11px] ${active ? "text-fg" : "text-fg-3"}`}>
        <Icon className="size-5" />
        {label}
      </Link>
    );
  }
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className={`flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors ${
        active ? "bg-elevated text-fg" : "text-fg-2 hover:bg-elevated/60 hover:text-fg"
      }`}
    >
      <Icon className="size-4" />
      {label}
    </Link>
  );
}

function Sidebar() {
  const { config, state } = useApp();
  return (
    <aside className="fixed inset-y-0 left-0 hidden w-[232px] flex-col border-r border-line bg-canvas lg:flex">
      <div className="flex h-16 items-center gap-2.5 px-5">
        <div className="flex size-7 items-center justify-center rounded-md border border-line bg-card">
          <Vault className="size-4" />
        </div>
        <div>
          <p className="text-sm font-semibold leading-4">RateJar</p>
          <p className="text-[11px] text-fg-3">Target-rate padala vault</p>
        </div>
      </div>
      <nav className="flex flex-col gap-0.5 px-3 pt-2">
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
        {config?.contracts.vault && (
          <a href={explorer.contract(config.contracts.vault.id)} target="_blank" rel="noreferrer" className="block hover:text-fg-2">
            Vault contract ↗
          </a>
        )}
        {config?.tokenMode === "test" && (
          <p className="leading-relaxed">Funds are TUSDC, a RateJar Testnet token — not Circle USDC.</p>
        )}
      </div>
    </aside>
  );
}

function RoleSwitcher() {
  const { role, setRole } = useApp();
  return (
    <div role="radiogroup" aria-label="Role" className="flex h-8 items-center rounded-lg border border-line bg-card p-0.5">
      {(Object.keys(ROLE_LABEL) as Role[]).map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={role === value}
          onClick={() => setRole(value)}
          className={`h-full rounded-md px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors xl:px-3 ${
            role === value ? "bg-elevated text-fg" : "text-fg-3 hover:text-fg-2"
          }`}
        >
          {ROLE_LABEL[value]}
        </button>
      ))}
    </div>
  );
}

function TopBar() {
  const { setJudgeOpen } = useApp();
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-canvas/95 px-4 backdrop-blur sm:px-6">
      <Pill tone="pending" dot className="hidden sm:inline-flex">
        Stellar Testnet
      </Pill>
      <div className="flex items-center gap-2 lg:hidden">
        <Vault className="size-4" />
        <span className="text-sm font-semibold">RateJar</span>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <div className="hidden lg:block">
          <RoleSwitcher />
        </div>
        <WalletChip />
        <button
          type="button"
          onClick={() => setJudgeOpen(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[12px] font-medium whitespace-nowrap text-fg-2 transition-colors hover:border-line-hover hover:text-fg"
        >
          <FlaskConical className="size-3.5" />
          <span className="hidden xl:inline">Judge Playground</span>
        </button>
      </div>
    </header>
  );
}

function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div className="pointer-events-none fixed right-4 bottom-20 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2 lg:bottom-4">
      {toasts.map((toast) => (
        <div key={toast.id} role="status" className="card pointer-events-auto p-4 shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
          <div className="flex items-start gap-3">
            <span
              className={`mt-1.5 size-2 shrink-0 rounded-full ${
                toast.tone === "verified" ? "bg-verified" : toast.tone === "blocked" ? "bg-blocked" : "bg-pending"
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{toast.title}</p>
              {toast.detail && <p className="mt-1 text-[13px] break-words text-fg-2">{toast.detail.length === 64 ? <span className="mono">{toast.detail.slice(0, 16)}…</span> : toast.detail}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {toast.href && (
                  <a href={toast.href} target="_blank" rel="noreferrer" className="text-[13px] text-action hover:underline">
                    View on Stellar Expert ↗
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

export function Shell({ children }: { children: ReactNode }) {
  const { stateError, config } = useApp();
  return (
    <div className="min-h-screen">
      <Sidebar />
      <div className="lg:pl-[232px]">
        <TopBar />
        <div className="border-b border-line px-4 py-2 lg:hidden">
          <RoleSwitcher />
        </div>
        {config && !config.demoControls && (
          <div className="border-b border-line bg-card px-6 py-2.5 text-[13px] text-fg-2">
            Read-only mode: demo signing is off on this server. Set <span className="mono">ENABLE_DEMO_CONTROLS=true</span> to act
            as each role with its Testnet key.
          </div>
        )}
        {stateError && (
          <div className="border-b border-blocked/30 bg-blocked/10 px-6 py-2.5 text-[13px] text-blocked">
            Can't reach the RateJar API: {stateError}
          </div>
        )}
        <main className="mx-auto max-w-[1240px] px-4 py-6 pb-24 sm:px-6 lg:py-8 lg:pb-10">{children}</main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-canvas lg:hidden">
        {NAV.map((item) => (
          <NavItem key={item.to} {...item} compact />
        ))}
      </nav>
      <Toasts />
      <JudgeDrawer />
    </div>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-fg-2">{description}</p>}
      </div>
      {action}
    </div>
  );
}
