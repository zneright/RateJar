// Log in or create an account: a one-tap quick test account (key kept in this
// browser) or a passkey wallet. Saved accounts in this browser can be
// switched to with one tap.

import { Fingerprint, KeyRound, Trash2, UserRound, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createQuickAccount, removeAccount, savedAccounts, shortAddress, upsertAccount, type SavedAccount } from "../lib/account";
import { errorText } from "../lib/api";
import { loadWallet } from "../lib/explorer";
import { useApp } from "../lib/store";
import { Button, Modal, Pill } from "./ui";

export function SignInDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone?: () => void }) {
  const { signIn, notify } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, force] = useState(0);
  const saved = savedAccounts();
  const passkeys = typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";

  // Load the wallet code as soon as the dialog opens. Browsers only allow the
  // passkey prompt shortly after the tap, so it must not wait on a download.
  const wallets = useRef<Awaited<ReturnType<typeof loadWallet>> | null>(null);
  const [walletReady, setWalletReady] = useState(false);
  useEffect(() => {
    if (!open || !passkeys || wallets.current) return;
    loadWallet()
      .then((mod) => {
        mod.kit();
        wallets.current = mod;
        setWalletReady(true);
      })
      .catch(() => undefined);
  }, [open, passkeys]);

  const run = async (key: string, task: () => Promise<SavedAccount>) => {
    setBusy(key);
    setError(null);
    try {
      const account = await task();
      await signIn(account);
      onClose();
      onDone?.();
    } catch (err) {
      setError(key === "create" || key === "connect" ? passkeyErrorText(err, key) : errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const quick = () => run("quick", createQuickAccount);

  const passkey = (kind: "create" | "connect") =>
    run(kind, async () => {
      const mod = wallets.current ?? (await loadWallet());
      const label = `RateJar ${new Date().toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}`;
      const wallet = kind === "create" ? await mod.createPasskeyWallet(label) : await mod.connectPasskeyWallet();
      const account: SavedAccount = { address: wallet.contractId, kind: "passkey" };
      upsertAccount(account);
      return account;
    });

  return (
    <Modal open={open} onClose={onClose} title="Log in to RateJar" width="max-w-md">
      <div className="space-y-5">
        {saved.length > 0 && (
          <section>
            <p className="text-label text-fg-3">Accounts in this browser</p>
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
              {saved.map((a) => (
                <li key={a.address} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-elevated text-fg-2">
                    {a.kind === "passkey" ? <Fingerprint className="size-4" /> : <UserRound className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-cell text-fg">{a.name || (a.kind === "passkey" ? "Passkey wallet" : "Test account")}</p>
                    <p className="mono text-caption text-fg-3">{shortAddress(a.address, 6, 4)}</p>
                  </div>
                  <Button size="sm" busy={busy === a.address} disabled={busy !== null} onClick={() => run(a.address, async () => a)}>
                    Log in
                  </Button>
                  <button
                    type="button"
                    aria-label="Remove from this browser"
                    title="Remove from this browser"
                    className="rounded p-1 text-fg-3 hover:text-blocked"
                    onClick={() => {
                      if (a.kind === "local" && !window.confirm("Remove this test account? Its key is only in this browser, so it can't be recovered.")) return;
                      removeAccount(a.address);
                      force((n) => n + 1);
                      notify({ tone: "pending", title: "Account removed from this browser" });
                    }}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="space-y-2.5">
          <p className="text-label text-fg-3">{saved.length ? "Or add an account" : "Create an account"}</p>
          <button
            type="button"
            onClick={quick}
            disabled={busy !== null}
            className="flex w-full items-start gap-3 rounded-lg border border-line bg-elevated/40 p-4 text-left transition-colors hover:border-line-hover disabled:opacity-60"
          >
            <Zap className="mt-0.5 size-5 shrink-0 text-amber" />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-card-title">
                Quick test account <Pill tone="pending">Testnet only</Pill>
              </span>
              <span className="mt-1 block text-cell text-fg-2">
                One tap. A new Stellar key is made and kept in this browser. Good for trying RateJar on any device.
              </span>
              {busy === "quick" && <span className="mt-1 block text-caption text-fg-3">Creating and signing in…</span>}
            </span>
          </button>

          <div className="rounded-lg border border-line p-4">
            <div className="flex items-start gap-3">
              <Fingerprint className="mt-0.5 size-5 shrink-0 text-brand-bright" />
              <div className="min-w-0 flex-1">
                <p className="text-card-title">Passkey wallet</p>
                <p className="mt-1 text-cell text-fg-2">
                  Your face, fingerprint or screen lock controls a smart-contract wallet. No seed phrase, and nothing secret is stored here.
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 pl-8">
              <Button size="sm" variant="primary" busy={busy === "create"} disabled={busy !== null || !passkeys} onClick={() => passkey("create")}>
                <KeyRound className="size-3.5" /> Create
              </Button>
              <Button size="sm" busy={busy === "connect"} disabled={busy !== null || !passkeys} onClick={() => passkey("connect")}>
                I have one
              </Button>
            </div>
            {!passkeys && <p className="mt-2 pl-8 text-caption text-fg-3">This browser doesn't support passkeys. Use a quick test account.</p>}
            {passkeys && !walletReady && <p className="mt-2 pl-8 text-caption text-fg-3">Getting passkeys ready…</p>}
            {(busy === "create" || busy === "connect") && (
              <p className="mt-2 pl-8 text-caption text-fg-2">
                Follow your device's prompt (Windows Hello, Touch ID, your phone's screen lock, or scan the QR with your phone). Creating also sets up your wallet on Testnet, about 10 seconds.
              </p>
            )}
          </div>
        </section>

        {error && (
          <div role="alert" className="rounded-lg border border-blocked/30 bg-blocked/10 px-3 py-2.5 text-cell text-blocked">
            <p>{error}</p>
            <button type="button" className="mt-1.5 font-medium underline-offset-2 hover:underline" onClick={quick}>
              Use a quick test account instead
            </button>
          </div>
        )}
        <p className="text-caption text-fg-3">
          Everything runs on Stellar Testnet with test money. You sign your own actions; RateJar only pays the network fee.
        </p>
      </div>
    </Modal>
  );
}

/** Turns WebAuthn's terse browser errors into what to do next. */
function passkeyErrorText(error: unknown, kind: "create" | "connect"): string {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "NotAllowedError" || /timed out or was not allowed/i.test(message)) {
    return kind === "create"
      ? "The passkey prompt was closed or timed out, so no wallet was made. Tap Create again and finish the prompt (Windows Hello PIN or fingerprint, Touch ID, or scan the QR code with your phone)."
      : "No passkey was chosen, or the prompt timed out. Tap \u201cI have one\u201d again and pick your RateJar passkey. If you never made one on this site, tap Create.";
  }
  if (name === "InvalidStateError") return "This device already has a RateJar passkey. Tap \u201cI have one\u201d to use it.";
  if (name === "SecurityError") return "Passkeys don't work on this address. Open RateJar from its normal https:// link and try again.";
  if (name === "NotSupportedError") return "This device can't make a passkey. Use a quick test account instead.";
  return errorText(error);
}

