// A sender can support more than one family (parents in one province, a
// sibling's household in another) from one account and one vault: each family
// is a named group of that vault's jars, with its own members and invites.
// This is the list to switch between them and to add another one. Members see
// only the family they joined.

import { Check, ChevronsUpDown, Plus, Users } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../lib/api";
import { navigate, ROUTES } from "../lib/router";
import { useApp } from "../lib/store";
import { ROLE_NAME } from "./AccountChip";
import { Button, Modal, Pill } from "./ui";

const DEFAULT_MAX = 4;

export function FamiliesList({ onDone }: { onDone?: () => void }) {
  const { households, household, selectHousehold, reloadMe, notify, account, config, profile } = useApp();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const max = config?.maxFamilies ?? DEFAULT_MAX;
  const myVault = households.find((h) => h.owner === account?.address && h.role === "ofw");
  const owned = myVault ? households.filter((h) => h.vaultId === myVault.vaultId).length : 0;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const made = myVault ? await api.createFamily(myVault.vaultId, name.trim()) : await api.createHousehold(name.trim());
      notify({ tone: "verified", title: `${made.name} added`, detail: "Next: make this family's jars." });
      await reloadMe();
      selectHousehold(made.vaultId, made.familyId);
      setCreating(false);
      setName("");
      onDone?.();
      navigate(ROUTES.jars);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
        {households.map((h) => {
          const current = h.vaultId === household?.vaultId && h.familyId === household?.familyId;
          return (
            <li key={`${h.vaultId}:${h.familyId}`}>
              <button
                type="button"
                onClick={() => {
                  selectHousehold(h.vaultId, h.familyId);
                  onDone?.();
                }}
                aria-current={current ? "true" : undefined}
                className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors ${current ? "bg-elevated" : "hover:bg-elevated/60"}`}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-line bg-card text-fg-2">
                  <Users className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-cell font-medium text-fg">{h.name}</span>
                  <span className="block truncate text-caption text-fg-3">
                    {h.owner === account?.address ? "You send to this family" : `${h.ownerName ?? "Someone"} sends to this family`}
                  </span>
                </span>
                <Pill tone={h.role === "ofw" ? "action" : h.role === "cosigner" ? "pending" : "neutral"}>{ROLE_NAME[h.role]}</Pill>
                {current && <Check className="size-4 shrink-0 text-brand-bright" aria-label="Current family" />}
              </button>
            </li>
          );
        })}
      </ul>

      {creating ? (
        <form
          className="space-y-3 rounded-lg border border-line p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label className="block">
            <span className="label">Name this family</span>
            <input
              className="field"
              name="family-name"
              autoComplete="off"
              maxLength={40}
              autoFocus
              placeholder={profile?.name ? "e.g. Mama & Papa in Cebu…" : "e.g. Lola's house…"}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <span className="mt-1.5 block text-caption text-fg-3">
              Only you and this family see the name; it is never written on-chain. It lives in your same account and vault, with its own jars and its own invites.
            </span>
          </label>
          {error && <p className="rounded-lg border border-blocked/30 bg-blocked/10 px-3 py-2 text-cell text-blocked">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreating(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="action" busy={busy} disabled={!name.trim()}>
              Add family
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-fg-3">
            <span className="num">{owned}</span> of up to <span className="num">{max}</span> families. They share your vault's 8 jars.
          </p>
          <Button size="sm" onClick={() => setCreating(true)} disabled={owned >= max}>
            <Plus className="size-3.5" aria-hidden /> Add a family
          </Button>
        </div>
      )}
    </div>
  );
}

/** Shows the current family; opens the list to switch or add one. */
export function FamilySwitcher({ className = "" }: { className?: string }) {
  const { household, mode } = useApp();
  const [open, setOpen] = useState(false);
  if (mode !== "household" || !household) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex w-full items-center gap-2.5 rounded-lg border border-line bg-canvas px-2.5 py-2 text-left transition-colors hover:border-line-hover ${className}`}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-brand text-[#F3F6F4]">
          <Users className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-cell font-medium text-fg">{household.name}</span>
          <span className="block truncate text-caption text-fg-3">{ROLE_NAME[household.role]}</span>
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-fg-3" aria-hidden />
        <span className="sr-only">Switch family</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Your families" width="max-w-md">
        <FamiliesList onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}
