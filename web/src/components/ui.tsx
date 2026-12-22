// UI primitives. Restrained by design: hairline borders, no glow, semantic
// colour only where it carries meaning.

import { Check, Copy, ExternalLink, KeyRound, PenLine, X } from "lucide-react";
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { shortAddress, shortHash } from "../lib/format";
import { useApp } from "../lib/store";

type Variant = "primary" | "action" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-fg text-canvas hover:bg-primary-hover",
  action: "bg-action text-on-action hover:bg-action-hover",
  secondary: "bg-elevated text-fg border border-line hover:border-line-hover",
  ghost: "text-fg-2 hover:text-fg hover:bg-elevated",
  danger: "bg-elevated text-blocked border border-line hover:border-blocked/60",
};

export function Button({
  variant = "secondary",
  size = "md",
  busy,
  className = "",
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; busy?: boolean }) {
  const sizes = size === "sm" ? "h-9 px-3 text-[13px] sm:h-8" : "h-11 px-4 text-sm sm:h-[38px]";
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] select-none active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45 disabled:active:translate-y-0 ${sizes} ${VARIANTS[variant]} ${className}`}
      disabled={disabled || busy}
      {...rest}
    >
      {busy && <span aria-hidden className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" />}
      {children}
    </button>
  );
}

export type Tone = "verified" | "pending" | "blocked" | "neutral" | "action";

const TONES: Record<Tone, string> = {
  verified: "text-verified bg-verified/10 border-verified/25",
  pending: "text-pending bg-pending/10 border-pending/25",
  blocked: "text-blocked bg-blocked/10 border-blocked/25",
  neutral: "text-fg-2 bg-elevated border-line",
  action: "text-action bg-action/10 border-action/25",
};

export function Pill({ tone = "neutral", dot, children, className = "" }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-badge whitespace-nowrap ${TONES[tone]} ${className}`}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/** Marks anything signed by a server-held Testnet key rather than the user's own wallet. */
export function DemoKeyBadge({ className = "" }: { className?: string }) {
  const { mode } = useApp();
  // In your own family every action is yours, signed in your browser: no stamp needed.
  // The demo discloses that a server-held Testnet key signs for the chosen role.
  if (mode !== "demo") return null;
  return (
    <span
      title="Signed by a server-held Stellar Testnet key for this role (demo only; enabled by ENABLE_DEMO_CONTROLS)."
      className={`inline-flex h-5 items-center gap-1 rounded border border-pending/30 bg-pending/10 px-1.5 text-[11px] font-medium text-pending ${className}`}
    >
      <KeyRound className="size-3" /> Demo Testnet Key
    </span>
  );
}

/** Marks an action signed by the person's own account (the server only pays the fee). */
export function SignedByYouBadge({ className = "" }: { className?: string }) {
  return (
    <span
      title="You sign this with your own account in this browser. RateJar only pays the network fee."
      className={`inline-flex h-5 items-center gap-1 rounded border border-verified/25 bg-verified/10 px-1.5 text-[11px] font-medium text-verified ${className}`}
    >
      <PenLine className="size-3" /> Signed by you
    </span>
  );
}

export function SimulatedBadge({ children = "Simulated" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex h-5 items-center rounded border border-pending/30 bg-pending/10 px-1.5 text-[11px] font-medium text-pending">
      {children}
    </span>
  );
}

export function Card({ id, title, action, children, className = "", padded = true }: { id?: string; title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section id={id} className={`card ${className}`}>
      {(title || action) && (
        <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-6 py-3">
          <h2 className="text-card-title text-fg">{title}</h2>
          {action}
        </header>
      )}
      <div className={padded ? "p-6" : ""}>{children}</div>
    </section>
  );
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-elevated hover:text-fg"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="size-3.5 text-verified" /> : <Copy className="size-3.5" />}
    </button>
  );
}

export function Address({ value, head = 6, tail = 6, copy = true, href }: { value: string; head?: number; tail?: number; copy?: boolean; href?: string }) {
  const text = shortAddress(value, head, tail);
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="mono truncate text-[13px] text-fg-2 hover:text-fg" title={value}>
          {text}
        </a>
      ) : (
        <span className="mono truncate text-[13px] text-fg-2" title={value}>
          {text}
        </span>
      )}
      {copy && <CopyButton value={value} label="Copy address" />}
    </span>
  );
}

export function TxLink({ hash, href, label }: { hash: string; href: string; label?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-fg-2 hover:text-fg" title={hash}>
      <span className="mono">{label ?? shortHash(hash, 6)}</span>
      <ExternalLink className="size-3" />
    </a>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-4 flex size-11 items-center justify-center rounded-xl border border-line bg-elevated text-fg-2">{icon}</div>
      <p className="text-card-title text-fg">{title}</p>
      {children && <div className="mt-1.5 max-w-sm text-cell text-fg-2">{children}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, width = "max-w-lg" }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  // Portal to <body>: a parent with backdrop-filter or transform (the sticky,
  // blurred top bars) would otherwise become the box the overlay is fixed to.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-scrim p-0 backdrop-blur-[2px] sm:items-center sm:p-6" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`card max-h-[92vh] w-full overflow-y-auto overscroll-contain rounded-b-none pb-[env(safe-area-inset-bottom)] shadow-float sm:rounded-[var(--radius-card)] sm:pb-0 ${width}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-card-title">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 rounded-md p-1.5 text-fg-3 transition-colors hover:bg-elevated hover:text-fg">
            <X className="size-4" />
          </button>
        </header>
        <div className="p-6">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-fg-3">{hint}</span>}
    </label>
  );
}

export function Stat({ label, value, sub, loading }: { label: string; value: ReactNode; sub?: ReactNode; loading?: boolean }) {
  return (
    <div className="card p-5 sm:p-6">
      <p className="text-label text-fg-2">{label}</p>
      {loading ? <Skeleton className="mt-3 h-8 w-36" /> : <p className="num mt-2 text-kpi">{value}</p>}
      <div className="mt-1 min-h-5 text-cell text-fg-3">{sub}</div>
    </div>
  );
}

/** Explains why an action is unavailable for the current role. */
export function RoleNote({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-line bg-elevated px-4 py-3 text-[13px] text-fg-2">{children}</p>;
}
