// App-wide state: active role, server config, the live vault snapshot (polled),
// FX quotes, the passkey wallet, and a toast queue for transaction results.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, errorText, type AppConfig, type DemoRole, type FxCurrent, type TxResult, type VaultState } from "./api";
import { loadWallet } from "./explorer";
import type { PasskeyWallet } from "./stellar";

export type Role = "ofw" | "family" | "cosigner";

export const ROLE_LABEL: Record<Role, string> = {
  ofw: "OFW Sender",
  family: "Family Member",
  cosigner: "Co-Signer",
};

export const ROLE_TO_DEMO: Record<Role, DemoRole> = { ofw: "owner", family: "family", cosigner: "cosigner" };

export interface Toast {
  id: number;
  tone: "verified" | "blocked" | "pending";
  title: string;
  detail?: string;
  href?: string;
  demoSigner?: boolean;
}

interface AppContextValue {
  role: Role;
  setRole: (role: Role) => void;
  config: AppConfig | null;
  state: VaultState | null;
  stateError: string | null;
  fx: FxCurrent | null;
  refresh: (fresh?: boolean) => Promise<void>;
  wallet: PasskeyWallet | null;
  setWallet: (wallet: PasskeyWallet | null) => void;
  toasts: Toast[];
  notify: (toast: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
  /** Runs a vault call with the active role's Demo Testnet Key and reports the result. */
  act: (method: string, args: Record<string, unknown>, success: string, roleOverride?: Role) => Promise<TxResult | null>;
  judgeOpen: boolean;
  setJudgeOpen: (open: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [role, setRoleState] = useState<Role>(() => (localStorage.getItem("ratejar-role") as Role) || "ofw");
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [state, setState] = useState<VaultState | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [fx, setFx] = useState<FxCurrent | null>(null);
  const [wallet, setWalletState] = useState<PasskeyWallet | null>(null);
  const setWallet = useCallback((next: PasskeyWallet | null) => {
    if (next) localStorage.setItem("ratejar-passkey", "1");
    else localStorage.removeItem("ratejar-passkey");
    setWalletState(next);
  }, []);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [judgeOpen, setJudgeOpen] = useState(false);
  const toastId = useRef(0);

  const setRole = useCallback((next: Role) => {
    localStorage.setItem("ratejar-role", next);
    setRoleState(next);
  }, []);

  const refresh = useCallback(async (fresh = false) => {
    try {
      const [nextState, nextFx] = await Promise.all([api.state(fresh), api.fxCurrent()]);
      setState(nextState);
      setFx(nextFx);
      setStateError(null);
    } catch (error) {
      setStateError(errorText(error));
    }
  }, []);

  useEffect(() => {
    api.config().then(setConfig).catch((error) => setStateError(errorText(error)));
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    // Only pull in the wallet SDK if this browser has a stored passkey session.
    if (localStorage.getItem("ratejar-passkey") === "1") {
      loadWallet()
        .then((m) => m.restorePasskeyWallet())
        .then(setWallet)
        .catch(() => setWallet(null));
    }
    return () => window.clearInterval(timer);
  }, [refresh]);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);

  const notify = useCallback(
    (toast: Omit<Toast, "id">) => {
      const id = ++toastId.current;
      setToasts((all) => [...all.slice(-3), { ...toast, id }]);
      window.setTimeout(() => dismiss(id), toast.tone === "blocked" ? 12_000 : 8_000);
    },
    [dismiss],
  );

  const act = useCallback(
    async (method: string, args: Record<string, unknown>, success: string, roleOverride?: Role) => {
      try {
        const result = await api.demoAct(ROLE_TO_DEMO[roleOverride ?? role], method, args);
        notify({ tone: "verified", title: success, href: result.url, detail: result.hash, demoSigner: true });
        await refresh(true);
        return result;
      } catch (error) {
        notify({ tone: "blocked", title: "Transaction rejected", detail: errorText(error) });
        return null;
      }
    },
    [notify, refresh, role],
  );

  const value = useMemo(
    () => ({
      role,
      setRole,
      config,
      state,
      stateError,
      fx,
      refresh,
      wallet,
      setWallet,
      toasts,
      notify,
      dismiss,
      act,
      judgeOpen,
      setJudgeOpen,
    }),
    [role, setRole, config, state, stateError, fx, refresh, wallet, setWallet, toasts, notify, dismiss, act, judgeOpen],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside AppProvider");
  return value;
}

/** Ticks every second, for countdowns. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
