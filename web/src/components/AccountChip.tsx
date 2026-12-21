// Top-bar account chip for a signed-in person: name, family switcher,
// balance with Add money (a simulated top-up on Testnet), and log out.

import { Fingerprint, LogOut, UserPlus, UserRound } from "lucide-react";
import { useState } from "react";
import { savedAccounts, session, setActive, shortAddress, type SavedAccount } from "../lib/account";
import { SignInDialog } from "./SignInDialog";
import { errorText } from "../lib/api";
import { explorer } from "../lib/explorer";
import { AddMoneyButton } from "./AddMoney";
import { formatUnits } from "../lib/format";
import { useApp } from "../lib/store";
import { Address, Button, Field, Modal, Pill } from "./ui";
import { api } from "../lib/api";
import { FamiliesList } from "./Families";

export const ROLE_NAME = { ofw: "OFW Sender", family: "Family Member", cosigner: "Co-Signer" } as const;

export function AccountChip() {
  const { account, profile, balance, signOut, reloadMe, notify } = useApp();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  if (!account) return null;
  const display = profile?.name || (account.kind === "passkey" ? "Passkey wallet" : "Test account");

  const saveName = async () => {
    try {
      await api.setName(name);
      await reloadMe();
      setName("");
      notify({ tone: "verified", title: "Name saved", detail: "Stored on RateJar's server, never on-chain." });
    } catch (error) {
      notify({ tone: "blocked", title: "Couldn't save name", detail: errorText(error) });
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Your account: ${display}`}
        title={`Your account: ${display}`}
        className="inline-flex size-9 items-center justify-center rounded-lg border border-line text-fg-2 transition-colors hover:border-line-hover hover:bg-elevated hover:text-fg lg:size-8"
      >
        {account.kind === "passkey" ? <Fingerprint className="size-4" aria-hidden /> : <UserRound className="size-4" aria-hidden />}
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Your account" width="max-w-md">
        <div className="space-y-5">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-full bg-elevated text-fg-2">
              {account.kind === "passkey" ? <Fingerprint className="size-5" /> : <UserRound className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-card-title">{display}</p>
              <Address value={account.address} head={6} tail={6} href={account.kind === "passkey" ? explorer.contract(account.address) : explorer.account(account.address)} />
            </div>
            {account.kind === "local" ? <Pill tone="pending">Testnet key in this browser</Pill> : <Pill tone="verified">Passkey</Pill>}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-line p-4">
            <div>
              <p className="text-label text-fg-3">Your balance</p>
              <p className="num mt-1 text-kpi">
                ${balance === null ? "—" : formatUnits(balance)} <span className="text-cell font-normal text-fg-3">USD</span>
              </p>
            </div>
            <AddMoneyButton />
          </div>

          <Field label="Your first name" hint="Shown only to your household. Kept on RateJar's server, never on-chain.">
            <div className="flex gap-2">
              <input className="field" placeholder={profile?.name || "e.g. Maria"} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
              <Button disabled={!name.trim()} onClick={saveName}>
                Save
              </Button>
            </div>
          </Field>

          <div>
            <p className="label">Your families</p>
            <FamiliesList onDone={() => setOpen(false)} />
          </div>

          <OtherAccounts onSwitched={() => setOpen(false)} />

          <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
            <span className="mono text-caption text-fg-3">{shortAddress(account.address, 6, 6)}</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                setOpen(false);
                await signOut();
              }}
            >
              <LogOut className="size-3.5" /> Log out
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

/**
 * Everyone who has used RateJar in this browser. Switching is instant while
 * that person's session is still valid (otherwise they sign the challenge
 * again). The choice is per tab, so two people can be open side by side.
 */
function OtherAccounts({ onSwitched }: { onSwitched: () => void }) {
  const { account, signIn, notify } = useApp();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const others = savedAccounts().filter((a) => a.address !== account?.address);

  const switchTo = async (next: SavedAccount) => {
    setBusy(next.address);
    try {
      if (session(next.address)) setActive(next.address);
      else await signIn(next);
      onSwitched();
    } catch (error) {
      notify({ tone: "blocked", title: "Couldn't switch account", detail: errorText(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <p className="label">Other accounts on this device</p>
      {others.length > 0 && (
        <ul className="mb-2 divide-y divide-line overflow-hidden rounded-lg border border-line">
          {others.map((a) => (
            <li key={a.address} className="flex items-center gap-3 px-3 py-2">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-elevated text-fg-2">
                {a.kind === "passkey" ? <Fingerprint className="size-3.5" /> : <UserRound className="size-3.5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-cell text-fg">{a.name || (a.kind === "passkey" ? "Passkey wallet" : "Test account")}</span>
                <span className="mono block truncate text-caption text-fg-3">{shortAddress(a.address)}</span>
              </span>
              <Button size="sm" busy={busy === a.address} disabled={busy !== null} onClick={() => switchTo(a)}>
                Switch
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
        <UserPlus className="size-3.5" aria-hidden /> Add another account
      </Button>
      <p className="mt-1.5 text-caption text-fg-3">Each browser tab can show a different person, e.g. you in one tab and a family member in another.</p>
      <SignInDialog
        open={adding}
        onClose={() => setAdding(false)}
        onDone={() => {
          setAdding(false);
          onSwitched();
        }}
      />
    </div>
  );
}

