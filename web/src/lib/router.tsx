// Minimal History-API router: a handful of routes don't justify a library.
//
//   /                 public landing page
//   /app              Overview        /app/jars       Family Jars
//   /app/receipts     Receipts        /app/overrides  Overrides
//   /join/:token      invite          /upload/:token  merchant upload (no app shell)
//
// The pre-landing paths (/jars, /receipts, /overrides) redirect into /app.

import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";

export const ROUTES = {
  landing: "/",
  overview: "/app",
  jars: "/app/jars",
  receipts: "/app/receipts",
  overrides: "/app/overrides",
} as const;

const LEGACY: Record<string, string> = {
  "/jars": ROUTES.jars,
  "/receipts": ROUTES.receipts,
  "/overrides": ROUTES.overrides,
};

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function navigate(to: string): void {
  if (to === window.location.pathname + window.location.hash) return;
  const [path, hash] = to.split("#");
  window.history.pushState(null, "", to);
  notify();
  if (hash && path === window.location.pathname) {
    // Same-page section link: let the section render, then scroll to it.
    requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView({ behavior: "smooth" }));
  } else {
    window.scrollTo({ top: 0 });
  }
}

/** Swap the current entry without adding history (redirects). */
export function replace(to: string): void {
  window.history.replaceState(null, "", to);
  notify();
}

function currentPath(): string {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const legacy = LEGACY[path];
  if (legacy) {
    window.history.replaceState(null, "", legacy + window.location.search + window.location.hash);
    return legacy;
  }
  return path;
}

export function usePath(): string {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    const update = () => setPath(currentPath());
    listeners.add(update);
    window.addEventListener("popstate", update);
    return () => {
      listeners.delete(update);
      window.removeEventListener("popstate", update);
    };
  }, []);
  return path;
}

export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handle} {...rest} />;
}
