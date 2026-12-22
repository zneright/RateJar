// CAP-87 post-quantum lock: an extra ML-DSA-65 key that must also sign before
// anyone changes who a jar pays out to, or lifts a freeze.

import { KeyRound, Lock, LockOpen } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../lib/api";
import { bindGuardian, hasGuardianKey, pendingKey } from "../lib/pqLock";
import { useApp } from "../lib/store";
import { Address, Button, Card, Pill } from "./ui";

export function PqLockCard() {
  const { household, state, act, notify } = useApp();
  const [busy, setBusy] = useState(false);
  if (!household || !state) return null;

  const isOfw = household.role === "ofw";
  const { supported, guardian } = state.pqLock;
  const keyHere = guardian ? hasGuardianKey(guardian) : false;

  const turnOn = async () => {
    setBusy(true);
    try {
      const key = await pendingKey(household.vaultId);
      const made = await api.pqGuardian(household.vaultId, key.publicKeyBase64);
      bindGuardian(key.seed, made.guardian);
      await act("set_pq_guardian", { guardian: made.guardian }, "Post-quantum lock is on");
    } catch (error) {
      notify({ tone: "blocked", title: "Couldn't turn on the lock", detail: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    await act("set_pq_guardian", { guardian: null }, "Post-quantum lock is off");
    setBusy(false);
  };

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {guardian ? <Lock className="size-4 text-verified" /> : <LockOpen className="size-4 text-fg-3" />} Post-quantum lock
        </span>
      }
      action={<Pill>CAP-87 · ML-DSA-65</Pill>}
    >
      {!supported ? (
        <p className="text-body text-fg-2">
          This family's vault was made before the lock existed, and vaults can't be upgraded. Families set up from now on get it.
        </p>
      ) : guardian ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="verified" dot>
              On
            </Pill>
            <span className="text-cell text-fg-2">Guardian</span>
            <Address value={guardian} head={4} tail={4} />
          </div>
          <p className="text-body text-fg-2">
            Adding a jar, changing who a jar pays out to, or unfreezing the vault now needs two signatures: your usual key and a quantum-safe
            ML-DSA-65 key. A stolen usual key alone can't redirect your family's money.
          </p>
          {isOfw && !keyHere && (
            <p className="rounded-lg border border-pending/30 bg-pending/5 px-4 py-3 text-cell text-fg-2">
              <KeyRound className="mr-1.5 inline size-3.5 text-pending" />
              The quantum-safe key is on the device that turned the lock on. Use that device to add jars or change payouts.
            </p>
          )}
          {isOfw && keyHere && (
            <Button size="sm" variant="ghost" busy={busy} onClick={turnOff}>
              Turn off
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-body text-fg-2">
            Adds a second, quantum-safe key. When it's on, nobody can add a jar or change who one pays out to with your usual key alone.
          </p>
          {isOfw ? (
            <Button size="sm" busy={busy} onClick={turnOn}>
              <Lock className="size-3.5" /> Turn on lock
            </Button>
          ) : (
            <p className="text-cell text-fg-3">Only the person who sends the money can turn it on.</p>
          )}
        </div>
      )}
      <p className="mt-4 text-caption text-fg-3">
        Testnet: the quantum-safe key stays in this browser's storage. Only this extra signature is post-quantum; Stellar
        transactions themselves are still signed with Ed25519.
      </p>
    </Card>
  );
}
