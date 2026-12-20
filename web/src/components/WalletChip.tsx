// Passkey wallet chip: create or connect a smart-account wallet (WebAuthn),
// fee-sponsored through OpenZeppelin Relayer Channels.

import { Fingerprint, LogOut, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { errorText } from "../lib/api";
import { useApp } from "../lib/store";
import { explorer, loadWallet, passkeySupported } from "../lib/explorer";
import { shortAddress } from "../lib/format";
import { BrandLockup } from "./BrandMark";
import { Address, Button, Modal } from "./ui";

export function WalletChip() {
  const { wallet, setWallet, notify } = useApp();
  const [open, setOpen] = useState(false);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<"create" | "connect" | null>(null);
  const [name, setName] = useState("family-member");

  useEffect(() => {
    void passkeySupported().then(setSupported);
  }, []);

  const run = async (kind: "create" | "connect") => {
    setBusy(kind);
    try {
      const wallets = await loadWallet();
      const next = kind === "create" ? await wallets.createPasskeyWallet(name.trim() || "family-member") : await wallets.connectPasskeyWallet();
      setWallet(next);
      notify({ tone: "verified", title: kind === "create" ? "Passkey wallet created" : "Passkey wallet connected", detail: next.contractId, href: explorer.contract(next.contractId) });
      setOpen(false);
    } catch (error) {
      notify({ tone: "blocked", title: "Passkey wallet", detail: errorText(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-card px-3 text-[12px] font-medium whitespace-nowrap text-fg-2 transition-colors hover:border-line-hover hover:text-fg"
      >
        <Fingerprint className={`size-3.5 ${wallet ? "text-verified" : ""}`} />
        <span className={`hidden sm:inline ${wallet ? "mono" : ""}`}>{wallet ? shortAddress(wallet.contractId) : "Passkey wallet"}</span>
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Passkey wallet">
        <BrandLockup subtitle="Seedless passkey smart account" className="mb-5" />
        {wallet ? (
          <div className="space-y-5">
            <div>
              <p className="label">Smart account (C… address)</p>
              <Address value={wallet.contractId} head={10} tail={10} href={explorer.contract(wallet.contractId)} />
            </div>
            <p className="text-[13px] text-fg-2">
              Link this wallet as a jar recipient from <span className="text-fg">Family Jars</span>, then claim with your passkey.
              Fees are sponsored by OpenZeppelin Relayer Channels.
            </p>
            <Button
              variant="ghost"
              onClick={async () => {
                await (await loadWallet()).disconnectPasskeyWallet();
                setWallet(null);
                setOpen(false);
              }}
            >
              <LogOut className="size-4" /> Disconnect
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <p className="text-[13px] leading-relaxed text-fg-2">
              A seedless smart-account wallet secured by a passkey on this device (stellar-accounts v0.8.0 via
              smart-account-kit 0.11.1). No seed phrase and no XLM needed: fees are relayed.
            </p>
            {supported === false && (
              <div className="flex gap-3 rounded-lg border border-pending/30 bg-pending/10 p-3 text-[13px] text-pending">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <span>
                  This browser has no platform passkey authenticator. You can still use every flow with the role's
                  <strong className="font-medium"> Demo Testnet Key</strong> (badged on each action).
                </span>
              </div>
            )}
            <label className="block">
              <span className="label">Passkey label (stored on this device only)</span>
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" busy={busy === "create"} disabled={busy !== null || supported === false} onClick={() => run("create")}>
                Create passkey wallet
              </Button>
              <Button busy={busy === "connect"} disabled={busy !== null || supported === false} onClick={() => run("connect")}>
                Connect existing
              </Button>
            </div>
            <p className="text-xs text-fg-3">smart-account-kit is unaudited software. Testnet only.</p>
          </div>
        )}
      </Modal>
    </>
  );
}
