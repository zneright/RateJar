// Light / dark theme. index.html applies the theme before first paint; this
// module keeps it in sync afterwards: the toggle, the saved choice, the
// system setting (followed until the person picks one) and the colours that
// SVG charts need as plain values.

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const KEY = "ratejar-theme";
const META: Record<Theme, string> = { light: "#F3F6F4", dark: "#0A0F0D" };
const listeners = new Set<() => void>();

function current(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function apply(theme: Theme, animate: boolean): void {
  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-switching");
    window.setTimeout(() => root.classList.remove("theme-switching"), 260);
  }
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", META[theme]);
  listeners.forEach((fn) => fn());
}

export function setTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
  apply(theme, true);
}

// Follow the system until the person makes a choice of their own.
const media = window.matchMedia("(prefers-color-scheme: dark)");
media.addEventListener("change", (e) => {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    /* ignore */
  }
  if (!saved) apply(e.matches ? "dark" : "light", true);
});

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, current, () => "light");
}

/** Resolved colour tokens for SVG libraries that need literal values (recharts). */
export function useChartColors() {
  const theme = useTheme();
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    theme,
    grid: v("--rj-line"),
    axis: v("--rj-fg-3"),
    fg: v("--rj-fg"),
    fg2: v("--rj-fg-2"),
    surface: v("--rj-elevated"),
    line: v("--rj-line"),
    target: v("--rj-amber"),
    brand: v("--rj-brand-bright"),
    mono: "IBM Plex Sans Variable, system-ui, sans-serif",
  };
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useTheme();
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-line text-fg-2 transition-colors hover:border-line-hover hover:bg-elevated hover:text-fg lg:size-8 ${className}`}
    >
      {theme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
    </button>
  );
}
