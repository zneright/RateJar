// Jar setup: tap the jars this family needs, then create them. Each jar type
// comes with its protection level (trust tier); how much goes into each jar is
// chosen on every send, so there is nothing else to fill in here.

import { Check } from "lucide-react";
import { useState } from "react";
import { jarLabel, jarMoney } from "../lib/jars";
import { fastLaneUnits, JAR_PRESETS, normalizeSplits, saveDefaultSplit, type JarKind, type TrustTier } from "../lib/jarPlanner";
import { useApp } from "../lib/store";
import { api, errorText } from "../lib/api";
import { JarGlyph } from "./JarVessel";
import { Button, DemoKeyBadge } from "./ui";

const MAX_JARS = 8;

/** What each protection level means, in one short line. */
const TIER_LINE: Record<TrustTier, string> = {
  Everyday: "Family can use it",
  Locked: "Only you can release it",
  Emergency: "Fast with 2 co-signers",
};

export function JarSetup({ onDone }: { onDone?: () => void }) {
  const { act, notify, canSign, vaultJarCount, mode, household, households, reloadMe, state } = useApp();
  // The 8-jar limit is per vault, shared by all of the sender's families.
  const slotsLeft = MAX_JARS - vaultJarCount;
  const have = new Set((state?.jars ?? []).map((j) => j.kind));
  const [picked, setPicked] = useState<JarKind[]>([]);
  const [progress, setProgress] = useState<string | null>(null);

  const toggle = (kind: JarKind) =>
    setPicked((all) => (all.includes(kind) ? all.filter((k) => k !== kind) : all.length < slotsLeft ? [...all, kind] : all));

  /**
   * Files every jar made since `before` under this family (kept off-chain, like
   * names). Reads the vault fresh, so a jar whose confirmation got lost to a
   * busy RPC node is still filed.
   */
  const fileNewJars = async (before: number) => {
    if (mode !== "household" || !household) return;
    try {
      const fresh = await api.state(true, household.vaultId);
      const known = new Set(households.filter((h) => h.vaultId === household.vaultId).flatMap((h) => h.jarIds));
      for (const jar of fresh.jars.filter((j) => j.id > before && !known.has(j.id))) {
        await api.assignJar(household.vaultId, household.familyId, jar.id);
      }
    } catch (error) {
      notify({ tone: "blocked", title: "Jars made, but not filed under this family", detail: errorText(error) });
    }
    await reloadMe();
  };

  const create = async () => {
    const plans = JAR_PRESETS.filter((p) => picked.includes(p.kind));
    if (plans.length === 0) return;
    const splits = normalizeSplits(plans.map((p) => p.weight));
    const firstSet = (state?.jars.length ?? 0) === 0;
    const before = vaultJarCount;
    const createdSplit: Record<number, number> = {};
    for (const [i, plan] of plans.entries()) {
      setProgress(`Making ${jarLabel(plan.kind)} (${i + 1} of ${plans.length})…`);
      const result = await act("create_jar", { kind: plan.kind, tier: plan.tier, fastLaneCap: fastLaneUnits(plan.tier, jarMoney(state).peso) }, `${jarLabel(plan.kind)} jar made`);
      if (!result) {
        await fileNewJars(before);
        setProgress(null);
        notify({ tone: "pending", title: `Stopped after ${i} of ${plans.length} jars`, detail: "Fix the issue and make the rest." });
        setPicked(plans.slice(i).map((p) => p.kind));
        return;
      }
      if (result.result) {
        const jarId = Number(result.result);
        createdSplit[jarId] = splits[i]!;
      }
    }
    await fileNewJars(before);
    // Only a first set seeds the default split; adding jars later keeps the old one.
    if (firstSet) saveDefaultSplit(createdSplit, household && mode === "household" ? `${household.vaultId}:${household.familyId}` : "");
    setProgress(null);
    setPicked([]);
    onDone?.();
  };

  if (slotsLeft <= 0) {
    return <p className="text-cell text-fg-2">Your vault already has the maximum of {MAX_JARS} jars, shared across your families.</p>;
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="text-body text-fg-2">Tap the jars this family needs. You can add more later.</p>
        <p className="mt-1 text-caption text-fg-3">
          <span className="num">{slotsLeft}</span> of {MAX_JARS} jar slots left{mode === "household" && household && household.familyCount > 1 ? ", shared by your families" : ""}.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {JAR_PRESETS.map((p) => {
          const on = picked.includes(p.kind);
          const made = have.has(p.kind);
          const full = !on && picked.length >= slotsLeft;
          return (
            <button
              key={p.kind}
              type="button"
              aria-pressed={on}
              disabled={made || full || progress !== null}
              onClick={() => toggle(p.kind)}
              className={`relative flex flex-col items-start rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                on ? "border-brand-bright bg-elevated" : "border-line hover:border-line-hover"
              }`}
            >
              <span
                className={`absolute top-2.5 right-2.5 flex size-5 items-center justify-center rounded-full border ${
                  on ? "border-brand-bright bg-brand-bright text-on-action" : "border-line"
                }`}
                aria-hidden
              >
                {on && <Check className="size-3" />}
              </span>
              <JarGlyph size={22} tier={p.tier} />
              <span className="mt-2 text-cell font-medium text-fg">{jarLabel(p.kind)}</span>
              <span className="text-caption text-fg-3">{made ? "Already made" : p.blurb}</span>
              <span className="mt-2 text-[11px] font-medium text-fg-2">{TIER_LINE[p.tier]}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <DemoKeyBadge />
        <Button variant="action" busy={progress !== null} disabled={picked.length === 0 || !canSign} onClick={create}>
          {progress ?? (picked.length === 0 ? "Pick at least one jar" : `Make ${picked.length} jar${picked.length === 1 ? "" : "s"}`)}
        </Button>
      </div>
      <p className="text-caption text-fg-3">
        Each jar is permanent and gets its own address. You'll choose how much goes into each jar every time you send.
      </p>
    </div>
  );
}
