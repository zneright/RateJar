// Top-bar account chip for a signed-in person: name, household switcher,
// TUSDC balance with a Testnet Fund button, and log out.

import { ChevronDown, Coins, Fingerprint, LogOut, UserRound } from "lucide-react";
import { useState } from "react";
import { shortAddress } from "../lib/account";
import { errorText } from "../lib/api";
import { explorer } from "../lib/explorer";
import { fundAccount } from "../lib/fund";
import { formatUnits } from "../lib/format";
import { useApp } from "../lib/store";
import { Address, Button, Field, Modal, Pill } from "./ui";
import { api } from "../lib/api";

export const ROLE_NAME = { ofw: "OFW Sender", family: "Family Member", cosigner: "Co-Signer" } as const;

export function AccountChip() {
  const { account, profile, household, households, selectHousehold, balance, signOut, reloadMe, config, notify } = useApp();
  const [open, setOpen] = useState(false);
  const [funding, setFunding] = useState(false);
  const [name, setName] = useState("");
  if (!account) return null;
  const display = profile?.name || (account.kind === "passkey" ? "Passkey wallet" : "Test account");

  const fund = async () => {
    if (!config) return;
    setFunding(true);
    try {
      const { url } = await fundAccount(account, config);
      notify({ tone: "verified", title: "Added 100 test TUSDC", href: url, detail: "Testnet money only" });
      await reloadMe();
    } catch (error) {
      notify({ tone: "blocked", title: "Couldn't fund this account", detail: errorText(error) });
    } finally {
      setFunding(false);
    }
  };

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
        className="flex h-9 max-w-[220px] items-center gap-2 rounded-lg border border-line bg-card pr-2 pl-1 text-left transition-colors hover:border-line-hover"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-elevated text-fg-2">
          {account.kind === "passkey" ? <Fingerprint className="size-3.5" /> : <UserRound className="size-3.5" />}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[13px] leading-4 font-medium text-fg">{display}</span>
          <span className="block truncate text-[11px] leading-3.5 text-fg-3">{household ? ROLE_NAME[household.role] : "No household yet"}</span>
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-fg-3" />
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

          <div className="rounded-lg border border-line p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-label text-fg-3">Your test money</p>
                <p className="num mt-1 text-kpi">
                  {balance === null ? "—" : formatUnits(balance)} <span className="text-cell font-normal text-fg-3">TUSDC</span>
                </p>
              </div>
              {config?.tokenMode === "test" && (
                <Button size="sm" variant="action" busy={funding} onClick={fund}>
                  <Coins className="size-3.5" /> Get 100 TUSDC
                </Button>
              )}
            </div>
            <p className="mt-2 text-caption text-fg-3">Free Testnet money for trying RateJar. It has no real value.</p>
          </div>

          <Field label="Your first name" hint="Shown only to your household. Kept on RateJar's server, never on-chain.">
            <div className="flex gap-2">
              <input className="field" placeholder={profile?.name || "e.g. Maria"} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
              <Button disabled={!name.trim()} onClick={saveName}>
                Save
              </Button>
            </div>
          </Field>

          {households.length > 1 && (
            <Field label="Household">
              <select className="field" value={household?.vaultId} onChange={(e) => selectHousehold(e.target.value)}>
                {households.map((h) => (
                  <option key={h.vaultId} value={h.vaultId}>
                    {h.name} · {ROLE_NAME[h.role]}
                  </option>
                ))}
              </select>
            </Field>
          )}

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
