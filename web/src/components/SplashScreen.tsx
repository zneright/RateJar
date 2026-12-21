// Branded loading: the full splash shown once per browser session on first
// load, and the compact <Loader /> for slow RPC, passkey and page loads.
//
// The splash never blocks the app: it is an overlay drawn while the app mounts
// underneath, it lasts about one second, any click or key skips it, and it is
// skipped entirely on later loads in the same session. Reduced motion shows
// the mark at rest and fades out almost at once.

import { useEffect, useState } from "react";
import { BrandMark } from "./BrandMark";

const SEEN_KEY = "ratejar-splash-seen";
const HOLD_MS = 1000;
const REDUCED_HOLD_MS = 250;

function seen(): boolean {
  try {
    return sessionStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function SplashScreen() {
  const [phase, setPhase] = useState<"show" | "leaving" | "gone">(() => (seen() ? "gone" : "show"));

  // Background tabs may never fire animationend: remove the overlay regardless.
  useEffect(() => {
    if (phase !== "leaving") return;
    const timer = window.setTimeout(() => setPhase("gone"), 400);
    return () => window.clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (phase !== "show") return;
    try {
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* ignore */
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const leave = () => setPhase("leaving");
    const timer = window.setTimeout(leave, reduced ? REDUCED_HOLD_MS : HOLD_MS);
    window.addEventListener("keydown", leave, { once: true });
    window.addEventListener("pointerdown", leave, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", leave);
      window.removeEventListener("pointerdown", leave);
    };
  }, [phase]);

  if (phase === "gone") return null;
  return (
    <div
      className="rj-splash fixed inset-0 z-[200] flex items-center justify-center bg-canvas"
      data-leaving={phase === "leaving"}
      onAnimationEnd={(e) => e.target === e.currentTarget && setPhase("gone")}
      role="status"
      aria-label="Loading RateJar"
    >
      <div className="flex items-center gap-3.5">
        <BrandMark size={56} motion="intro" />
        <span className="rj-splash-word text-[28px] leading-none font-semibold tracking-[-0.025em] text-fg" translate="no">
          RateJar
        </span>
      </div>
    </div>
  );
}

/** Compact branded loader for async work (page loads, RPC, passkey prompts). */
export function Loader({ label = "Loading…", size = 28, className = "" }: { label?: string; size?: number; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={`flex flex-col items-center justify-center gap-3 py-12 ${className}`}>
      <BrandMark size={size} motion="loop" />
      <span className="text-cell text-fg-3">{label}</span>
    </div>
  );
}
