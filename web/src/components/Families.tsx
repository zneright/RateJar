// A sender can support more than one family (parents in one province, a
// sibling's household in another): each family is its own vault with its own
// jars, members and invites. This is the list to switch between them and to
// start another one. Members see every family they joined, too.

import { Check, ChevronsUpDown, Plus, Users } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../lib/api";
import { navigate, ROUTES } from "../lib/router";
import { useApp } from "../lib/store";
import { ROLE_NAME } from "./AccountChip";
import { Button, Modal, Pill } from "./ui";

const DEFAULT_MAX = 5;

export function FamiliesList({ onDone }: { onDone?: () => void }) {
  const { households, household, selectHousehold, reloadMe, notify, account, config, profile } = useApp();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const max = config?.maxHouseholds ?? DEFAULT_MAX;
  const owned = households.filter((h) => h.owner === account?.address).length;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const made = await api.createHousehold(name.trim());
      notify({ tone: "verified", title: `${made.name} is live on Testnet`, href: made.deployUrl, detail: made.vaultId });
      await reloadMe();
      selectHousehold(made.vaultId);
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
          const current = h.vaultId === household?.vaultId;
          return (
            <li key={h.vaultId}>
              <button
                type="button"
                onClick={() => {
                  selectHousehold(h.vaultId);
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
              Only the family sees this name. It is never written on-chain. RateJar deploys a new vault for it on Testnet (about 10 seconds).
            </span>
          </label>
          {error && <p className="rounded-lg border border-blocked/30 bg-blocked/10 px-3 py-2 text-cell text-blocked">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreating(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="action" busy={busy} disabled={!name.trim()}>
              {busy ? "Creating vault…" : "Create family"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-fg-3">
            You send to <span className="num">{owned}</span> of up to <span className="num">{max}</span> families.
          </p>
          <Button size="sm" onClick={() => setCreating(true)} disabled={owned >= max}>
            <Plus className="size-3.5" aria-hidden /> Start another family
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
