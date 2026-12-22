// The sender's two safety tools: a freeze switch for a lost phone or stolen
// key, and a way to file money that reached the vault without naming a jar.

import { Snowflake } from "lucide-react";
import { useState } from "react";
import { formatUsd } from "../lib/format";
import { jarLabel, jarMoney } from "../lib/jars";
import { useApp } from "../lib/store";
import { Button, Card, Pill } from "./ui";

/** Shown to everyone in the family while the vault is frozen. */
export function FrozenBanner() {
  const { state, role } = useApp();
  if (!state?.vault.frozen) return null;
  return (
    <div role="status" className="border-b border-blocked/30 bg-blocked/10 px-4 py-2.5 text-cell text-fg sm:px-6">
      <span className="font-medium text-blocked">This family's vault is frozen.</span>{" "}
      {role === "ofw"
        ? "Nothing can be sent or claimed. You can still cancel a waiting padala. Unfreeze it under Family Jars, Advanced security."
        : "The sender paused it. Money in the jars is safe, and claiming works again once they unfreeze it."}
    </div>
  );
}

export function FreezeCard() {
  const { state, act } = useApp();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!state) return null;
  const { frozen } = state.vault;

  const set = async (next: boolean) => {
    setBusy(true);
    await act("emergency_freeze", { frozen: next }, next ? "Vault frozen" : "Vault unfrozen");
    setBusy(false);
    setAsking(false);
  };

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Snowflake className={`size-4 ${frozen ? "text-blocked" : "text-fg-3"}`} aria-hidden /> Freeze everything
        </span>
      }
      action={frozen ? <Pill tone="blocked" dot>Frozen</Pill> : <Pill>Off</Pill>}
    >
      <p className="text-body text-fg-2">
        Lost a phone, or something looks wrong? Freezing stops all sending, claiming and moving between jars until you lift it. You can
        still cancel a waiting padala and get your dollars back.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {frozen ? (
          <Button size="sm" variant="action" busy={busy} onClick={() => void set(false)}>
            Unfreeze
          </Button>
        ) : asking ? (
          <>
            <Button size="sm" variant="action" busy={busy} onClick={() => void set(true)}>
              Yes, freeze it
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
              Never mind
            </Button>
            <span className="text-cell text-fg-3">Your family can't claim until you unfreeze.</span>
          </>
        ) : (
          <Button size="sm" onClick={() => setAsking(true)}>
            Freeze the vault
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Only appears when someone sent tokens straight to the vault's address. */
export function UnassignedMoney() {
  const { state, role, act } = useApp();
  const [jarId, setJarId] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (role !== "ofw" || !state?.unassigned || state.jars.length === 0) return null;
  const pesos = BigInt(state.unassigned.pesos);
  const usdc = BigInt(state.unassigned.usdc);
  if (pesos <= 0n && usdc <= 0n) return null;
  const money = jarMoney(state);
  const target = state.jars.find((j) => j.id === jarId) ?? state.jars[0]!;

  const run = async (key: string, task: () => Promise<unknown>) => {
    setBusy(key);
    await task();
    setBusy(null);
  };

  return (
    <Card title="Money without a jar" className="mb-5" action={<Pill tone="pending">Needs you</Pill>}>
      <p className="text-body text-fg-2">Someone sent this straight to the vault's address, so it isn't in any jar yet. Only you can place it.</p>
      <div className="mt-4 space-y-3">
        {pesos > 0n && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="num text-card-title text-fg">{money.format(pesos)}</span>
            <select
              className="field h-9 w-auto py-0 text-[13px]"
              aria-label="Jar to put the money in"
              value={target.id}
              onChange={(e) => setJarId(Number(e.target.value))}
            >
              {state.jars.map((j) => (
                <option key={j.id} value={j.id}>
                  {jarLabel(j.kind)}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="action"
              busy={busy === "pesos"}
              disabled={busy !== null}
              onClick={() => void run("pesos", () => act("assign_pesos", { jarId: target.id }, `${money.format(pesos)} put in ${jarLabel(target.kind)}`))}
            >
              Put it in this jar
            </Button>
          </div>
        )}
        {usdc > 0n && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="num text-card-title text-fg">{formatUsd(usdc)}</span>
            <Button size="sm" busy={busy === "usdc"} disabled={busy !== null} onClick={() => void run("usdc", () => act("recover_usdc", {}, `${formatUsd(usdc)} back in your wallet`))}>
              Return it to my wallet
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
