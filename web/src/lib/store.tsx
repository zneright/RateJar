// App-wide state: who is signed in and which household they are looking at,
// server config, the live vault snapshot (polled), FX quotes, and a toast
// queue for transaction results.
//
// Two modes:
// - "household": a signed-in person in their own household vault. Every action
//   is signed with their own account (quick test key or passkey); the server
//   only pays the fee. Their role comes from their membership.
// - "demo": the shared demo vault, where the role switcher picks which
//   server-held Demo Testnet Key signs (badged), for judges and the Playground.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  activeAccount,
  clearSession,
  onAccountChange,
  saveSession,
  session,
  signEntry,
  proveChallenge,
  setActive,
  upsertAccount,
  type SavedAccount,
} from "./account";
import {
  api,
  errorText,
  setApiVault,
  type Account,
  type AppConfig,
  type DemoRole,
  type FxCurrent,
  type Household,
  type Member,
  type SigningRequest,
  type TxResult,
  type VaultState,
} from "./api";
import { setKeyScope } from "./crypto";
import { hasGuardianKey, signGuardianEntry } from "./pqLock";
import { loadWallet } from "./explorer";
import type { PasskeyWallet } from "./stellar";

export type Mode = "landing" | "demo" | "household";
const MODE_KEY = "ratejar-mode";
const HOUSEHOLD_KEY = "ratejar-household";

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

/** The transaction in flight, drawn full-screen by <TxOverlay />. */
export interface TxProgress {
  method: string;
  stage: "prepare" | "sign" | "send" | "done";
  /** The signer is a passkey: the "sign" step waits on the device prompt. */
  passkey: boolean;
  args?: Record<string, unknown>;
  result?: TxResult;
}

interface AppContextValue {
  mode: Mode;
  /** Opens the shared demo household (role switcher, Demo Testnet Keys). */
  enterDemo: () => void;
  /** Back to the landing page (signed-out view). */
  leaveDemo: () => void;
  /** The signed-in account in this browser, if any. */
  account: SavedAccount | null;
  profile: Account | null;
  households: Household[];
  household: Household | null;
  /** My TUSDC balance (stroops as a string), when it can be read. */
  balance: string | null;
  /** My TPHP (peso) balance; null when a G... account has no TPHP trustline yet. */
  pesoBalance: string | null;
  /** People in the current household (empty in the demo). */
  members: Member[];
  reloadMembers: () => Promise<void>;
  /** A person's first name in this household, or null. */
  nameOf: (address: string) => string | null;
  /** Picks a family (a named group of jars) inside a vault. */
  selectHousehold: (vaultId: string, familyId?: number) => void;
  /** Every jar in the vault, across families (the vault holds at most 8). */
  vaultJarCount: number;
  /** Signs in a saved account (challenge -> signature -> session). */
  signIn: (account: SavedAccount) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-reads /api/me (after joining or creating a household). */
  reloadMe: () => Promise<void>;
  meLoaded: boolean;
  /** Signs and submits a request someone else started (2-of-2 approvals). */
  cosign: (request: SigningRequest) => Promise<TxResult | null>;
  role: Role;
  /** A family member in a real household: they see only the jars that pay out to them. */
  memberView: boolean;
  setRole: (role: Role) => void;
  /** True when actions can be signed: own household, or demo with demo keys on. */
  canSign: boolean;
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
  tx: TxProgress | null;
  /** Shows (or, with null, closes) the transaction screen; "done" closes by itself. */
  trackTx: (next: TxProgress | null) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const familyKey = (vaultId: string, familyId: number) => `${vaultId}:${familyId}`;

/** The jar ids that belong to one family of a vault. */
export function familyJarIds(state: VaultState, family: Household): Set<number> {
  const assigned = new Set(family.assignedJarIds ?? []);
  return new Set(
    state.jars.filter((j) => (family.jarIds ?? []).includes(j.id) || ((family.isDefault ?? true) && !assigned.has(j.id))).map((j) => j.id),
  );
}

/**
 * What one person may see of a vault. The OFW sender and co-signers see the whole
 * family. A family member (`mine` set) sees only the jars that pay out to them,
 * and the padala and requests that touch those jars: not what the others get.
 */
function scopeToFamily(state: VaultState, family: Household, mine?: Set<string>): VaultState {
  const familyIds = familyJarIds(state, family);
  const jars = state.jars.filter((j) => familyIds.has(j.id) && (!mine || mine.has(j.recipient)));
  const ids = new Set(jars.map((j) => j.id));
  return {
    ...state,
    jars,
    orders: state.orders.filter((o) => o.splits.some((s) => ids.has(s.jarId))),
    overrides: state.overrides.filter((o) => ids.has(o.sourceJarId) || ids.has(o.targetJarId) || (mine?.has(o.requester) ?? false)),
  };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<SavedAccount | null>(() => {
    const a = activeAccount();
    return a && session(a.address) ? a : null;
  });
  const [profile, setProfile] = useState<Account | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [pesoBalance, setPesoBalance] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [householdId, setHouseholdId] = useState<string | null>(() => localStorage.getItem(HOUSEHOLD_KEY));
  const [meLoaded, setMeLoaded] = useState(false);
  const [demo, setDemo] = useState(() => localStorage.getItem(MODE_KEY) === "demo");
  const household =
    households.find((h) => familyKey(h.vaultId, h.familyId) === householdId) ??
    households.find((h) => h.vaultId === householdId) ??
    households[0] ??
    null;
  const mode: Mode = demo ? "demo" : account ? "household" : "landing";
  const vaultId = mode === "household" ? (household?.vaultId ?? null) : null;

  // Point the API client and the receipt key store at the vault being shown.
  setApiVault(vaultId);
  setKeyScope(vaultId);

  const [demoRole, setDemoRole] = useState<Role>(() => (localStorage.getItem("ratejar-role") as Role) || "ofw");
  const role: Role = mode === "household" && household ? household.role : demoRole;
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
  const [tx, setTx] = useState<TxProgress | null>(null);
  const txSeq = useRef(0);
  const trackTx = useCallback((next: TxProgress | null) => {
    const seq = ++txSeq.current;
    setTx(next);
    if (next?.stage === "done") {
      // A claim plays its 3D moment a little longer; the screen can be tapped away sooner.
      const hold = next.method === "claim_from_jar" ? 4_200 : 1_500;
      window.setTimeout(() => {
        if (txSeq.current === seq) setTx(null);
      }, hold);
    }
  }, []);
  const [judgeOpen, setJudgeOpen] = useState(false);
  const toastId = useRef(0);

  const setRole = useCallback((next: Role) => {
    localStorage.setItem("ratejar-role", next);
    setDemoRole(next);
  }, []);

  useEffect(
    () =>
      onAccountChange(() => {
        const a = activeAccount();
        setAccount(a && session(a.address) ? a : null);
      }),
    [],
  );

  const reloadMe = useCallback(async () => {
    const a = activeAccount();
    if (!a || !session(a.address)) {
      setProfile(null);
      setHouseholds([]);
      setMeLoaded(true);
      return;
    }
    try {
      const me = await api.me();
      setProfile(me.account);
      setHouseholds(me.households);
      setBalance(me.balance);
      setPesoBalance(me.pesoBalance);
      // Keep the name on the saved-accounts list in step with the profile.
      if (me.account?.name && me.account.name !== a.name) upsertAccount({ ...a, name: me.account.name });
    } catch (error) {
      // A session the server no longer knows: sign out locally.
      if ((error as { status?: number }).status === 401) {
        clearSession(a.address);
        setAccount(null);
      }
    } finally {
      setMeLoaded(true);
    }
  }, []);

  useEffect(() => {
    setMeLoaded(false);
    void reloadMe();
  }, [account?.address, reloadMe]);

  const reloadMembers = useCallback(async () => {
    if (!vaultId) return setMembers([]);
    try {
      setMembers((await api.members(vaultId, household?.familyId)).members);
    } catch {
      setMembers([]);
    }
  }, [vaultId, household?.familyId]);

  useEffect(() => {
    void reloadMembers();
  }, [reloadMembers]);

  const nameOf = useCallback(
    (address: string) => {
      const m = members.find((x) => x.address === address);
      if (!m) return null;
      return m.address === account?.address ? `${m.name || "You"} (you)` : m.name || null;
    },
    [members, account?.address],
  );

  const selectHousehold = useCallback((id: string, familyId?: number) => {
    const key = familyId === undefined ? id : familyKey(id, familyId);
    localStorage.setItem(HOUSEHOLD_KEY, key);
    setHouseholdId(key);
  }, []);

  // In a real household, show only the chosen family's jars, and the orders
  // and requests that touch them. The demo vault is one family.
  const memberView = mode === "household" && household?.role === "family";
  const mine = useMemo(
    () => (memberView ? new Set([account?.address, wallet?.contractId].filter((a): a is string => Boolean(a))) : undefined),
    [memberView, account?.address, wallet?.contractId],
  );
  const scoped = useMemo(() => (mode === "household" && household && state ? scopeToFamily(state, household, mine) : state), [mode, household, state, mine]);

  const signIn = useCallback(async (next: SavedAccount) => {
    const challenge = await api.authChallenge(next.address);
    const proof = await proveChallenge(next, challenge);
    const verified = await api.authVerify(next.address, proof);
    upsertAccount({ ...next, name: verified.account?.name || next.name });
    saveSession(next.address, { token: verified.token, expiresAt: verified.expiresAt });
    setActive(next.address);
    localStorage.removeItem(MODE_KEY);
    setDemo(false);
    setAccount(next);
  }, []);

  const signOut = useCallback(async () => {
    const a = activeAccount();
    await api.logout().catch(() => undefined);
    if (a) clearSession(a.address);
    setActive(null);
    setAccount(null);
    setProfile(null);
    setHouseholds([]);
  }, []);

  const enterDemo = useCallback(() => {
    localStorage.setItem(MODE_KEY, "demo");
    setDemo(true);
  }, []);
  const leaveDemo = useCallback(() => {
    localStorage.removeItem(MODE_KEY);
    setDemo(false);
  }, []);

  const refresh = useCallback(async (fresh = false) => {
    if (mode === "landing" || (mode === "household" && !vaultId)) {
      // Nothing vault-specific to show yet; keep the public rate fresh.
      try {
        setFx(await api.fxCurrent());
      } catch {
        /* the landing page shows its own empty state */
      }
      return;
    }
    try {
      const [nextState, nextFx] = await Promise.all([api.state(fresh, vaultId ?? ""), api.fxCurrent()]);
      setState(nextState);
      setFx(nextFx);
      setStateError(null);
    } catch (error) {
      setStateError(errorText(error));
    }
  }, [mode, vaultId]);

  useEffect(() => {
    setState(null);
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    api.config().then(setConfig).catch((error) => setStateError(errorText(error)));
    // Only pull in the wallet SDK if this browser has a stored passkey session.
    if (localStorage.getItem("ratejar-passkey") === "1") {
      loadWallet()
        .then((m) => m.restorePasskeyWallet())
        .then(setWallet)
        .catch(() => setWallet(null));
    }
  }, [setWallet]);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);

  const notify = useCallback(
    (toast: Omit<Toast, "id">) => {
      const id = ++toastId.current;
      setToasts((all) => [...all.slice(-3), { ...toast, id }]);
      window.setTimeout(() => dismiss(id), toast.tone === "blocked" ? 12_000 : 8_000);
    },
    [dismiss],
  );

  /** Signs my auth entries in a request; returns the result once everyone has signed. */
  const signMine = useCallback(
    async (request: SigningRequest, onStage?: (stage: "sign" | "send") => void): Promise<TxResult | "waiting"> => {
      if (!account || !config) throw new Error("Sign in first");
      let result: TxResult | undefined;
      for (const entry of request.entries.filter((e) => e.address === account.address && !e.signed)) {
        onStage?.("sign");
        const signed = await signEntry(account, entry.xdr, request.validUntil, config.networkPassphrase);
        onStage?.("send");
        const outcome = await api.txSign(request.id, signed);
        result = outcome.result;
      }
      // With the post-quantum lock on, the owner's browser also signs as the guardian (ML-DSA-65).
      const guardian = state?.pqLock?.guardian;
      const guardianEntries = request.entries.filter(
        (e) => !e.signed && e.address !== account.address && (e.address === guardian || hasGuardianKey(e.address)),
      );
      for (const entry of guardianEntries) {
        const signed = await signGuardianEntry(entry.address, entry.xdr, request.validUntil, config.networkPassphrase);
        const outcome = await api.txSign(request.id, signed, entry.address);
        result = outcome.result;
      }
      return result ?? "waiting";
    },
    [account, config, state?.pqLock?.guardian],
  );

  const act = useCallback(
    async (method: string, args: Record<string, unknown>, success: string, roleOverride?: Role) => {
      const base = { method, args, passkey: mode === "household" && account?.kind === "passkey" };
      trackTx({ ...base, stage: "prepare" });
      try {
        if (mode === "household") {
          if (!vaultId) throw new Error("Set up or join a household first");
          const prepared = await api.txPrepare(vaultId, method, args);
          const result = "submitted" in prepared ? prepared : await signMine(prepared, (stage) => trackTx({ ...base, stage }));
          if (result === "waiting") {
            trackTx(null);
            notify({ tone: "pending", title: "Signed. Waiting for the other co-signer", detail: "They'll see it under Requests." });
            return null;
          }
          trackTx({ ...base, stage: "done", result });
          notify({ tone: "verified", title: success, href: result.url, detail: result.hash });
          await Promise.all([refresh(true), reloadMe()]);
          // Testnet RPC nodes can trail the ledger the tx landed in by a moment; read once more.
          window.setTimeout(() => void refresh(true), 4_000);
          return result;
        }
        trackTx({ ...base, stage: "send" });
        const result = await api.demoAct(ROLE_TO_DEMO[roleOverride ?? role], method, args);
        trackTx({ ...base, stage: "done", result });
        notify({ tone: "verified", title: success, href: result.url, detail: result.hash, demoSigner: true });
        await refresh(true);
        return result;
      } catch (error) {
        trackTx(null);
        notify({ tone: "blocked", title: "Transaction rejected", detail: errorText(error) });
        return null;
      }
    },
    [mode, vaultId, signMine, notify, refresh, reloadMe, role, account?.kind, trackTx],
  );

  const cosign = useCallback(
    async (request: SigningRequest) => {
      const base = { method: request.method, passkey: account?.kind === "passkey" };
      trackTx({ ...base, stage: "sign" });
      try {
        const result = await signMine(request, (stage) => trackTx({ ...base, stage }));
        if (result === "waiting") {
          trackTx(null);
          notify({ tone: "pending", title: "Signed. Still waiting for another signature" });
          return null;
        }
        trackTx({ ...base, stage: "done", result });
        notify({ tone: "verified", title: "Approved by both co-signers", href: result.url, detail: result.hash });
        await refresh(true);
        return result;
      } catch (error) {
        trackTx(null);
        notify({ tone: "blocked", title: "Transaction rejected", detail: errorText(error) });
        return null;
      }
    },
    [signMine, notify, refresh, account?.kind, trackTx],
  );

  const value = useMemo(
    () => ({
      mode,
      enterDemo,
      leaveDemo,
      account,
      profile,
      households,
      household,
      balance,
      pesoBalance,
      members,
      reloadMembers,
      nameOf,
      selectHousehold,
      vaultJarCount: state?.jars.length ?? 0,
      signIn,
      signOut,
      reloadMe,
      meLoaded,
      cosign,
      canSign: mode === "household" || Boolean(config?.demoControls),
      role,
      setRole,
      config,
      state: scoped,
      memberView,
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
      tx,
      trackTx,
    }),
    [
      mode,
      enterDemo,
      leaveDemo,
      account,
      profile,
      households,
      household,
      balance,
      pesoBalance,
      members,
      reloadMembers,
      nameOf,
      selectHousehold,
      signIn,
      signOut,
      reloadMe,
      meLoaded,
      cosign,
      role,
      setRole,
      config,
      state,
      scoped,
      memberView,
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
      tx,
      trackTx,
    ],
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
