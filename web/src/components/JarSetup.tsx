// "Describe your family's needs" jar setup: prompt -> editable suggestions ->
// one confirmation -> jars created on-chain by the OFW sender.

import { Plus, Sparkles, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { jarLabel, TIER_HELP, TIER_TONE } from "../lib/jars";
import {
  DEFAULT_FAST_LANE_USDC,
  EXAMPLE_PROMPTS,
  fastLaneUnits,
  KINDS,
  planJars,
  saveDefaultSplit,
  TIERS,
  type JarPlan,
  type JarKind,
  type TrustTier,
} from "../lib/jarPlanner";
import { useApp } from "../lib/store";
import { Button, DemoKeyBadge, Pill } from "./ui";

const MAX_JARS = 8;

export function JarSetup({ onDone }: { onDone?: () => void }) {
  const { state, act, config, notify } = useApp();
  const existing = state?.jars.length ?? 0;
  const slotsLeft = MAX_JARS - existing;
  const [prompt, setPrompt] = useState("");
  const [plans, setPlans] = useState<JarPlan[] | null>(null);
  const [unmatched, setUnmatched] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  const total = useMemo(() => (plans ?? []).reduce((sum, p) => sum + (Number(p.split) || 0), 0), [plans]);

  const suggest = (text = prompt) => {
    const result = planJars(text, slotsLeft);
    setPlans(result.plans);
    setUnmatched(result.unmatched);
  };

  const update = (index: number, patch: Partial<JarPlan>) =>
    setPlans((all) =>
      (all ?? []).map((p, i) => {
        if (i !== index) return p;
        const next = { ...p, ...patch };
        // Only Emergency-tier jars may carry a fast-lane cap (enforced on-chain too).
        if (next.tier !== "Emergency") next.fastLaneUsdc = 0;
        else if (p.tier !== "Emergency" && next.fastLaneUsdc === 0) next.fastLaneUsdc = DEFAULT_FAST_LANE_USDC;
        return next;
      }),
    );

  const create = async () => {
    if (!plans || plans.length === 0) return;
    const createdSplit: Record<number, number> = {};
    for (const [i, plan] of plans.entries()) {
      setProgress(`Creating ${jarLabel(plan.kind)} (${i + 1}/${plans.length})…`);
      const result = await act(
        "create_jar",
        { kind: plan.kind, tier: plan.tier, fastLaneCap: fastLaneUnits(plan) },
        `${jarLabel(plan.kind)} jar created (${plan.tier})`,
      );
      if (!result) {
        setProgress(null);
        notify({ tone: "pending", title: `Stopped after ${i} of ${plans.length} jars`, detail: "Fix the issue and create the rest." });
        setPlans(plans.slice(i));
        return;
      }
      if (result.result) createdSplit[Number(result.result)] = plan.split;
    }
    if (total === 100) saveDefaultSplit(createdSplit);
    setProgress(null);
    setPlans(null);
    setPrompt("");
    onDone?.();
  };

  if (slotsLeft <= 0) {
    return <p className="text-[13px] text-fg-2">This vault already has the maximum of {MAX_JARS} jars.</p>;
  }

  return (
    <div className="space-y-5">
      <div>
        <label className="label" htmlFor="jar-prompt">
          What does your family need money for?
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="jar-prompt"
            className="field"
            placeholder="e.g. rent, groceries, and maintenance medicine for Lola"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && suggest()}
            maxLength={240}
          />
          <Button variant="primary" onClick={() => suggest()} disabled={!prompt.trim()}>
            <Sparkles className="size-4" /> Suggest jars
          </Button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {EXAMPLE_PROMPTS.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setPrompt(example);
                suggest(example);
              }}
              className="rounded-md border border-line px-2 py-1 text-[12px] text-fg-3 transition-colors hover:border-line-hover hover:text-fg-2"
            >
              {example}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-fg-3">
          Matched by keywords in your browser (English and Tagalog) — not AI, nothing is sent anywhere. Add “40% rent” to set a share.
          {existing > 0 && ` ${slotsLeft} of ${MAX_JARS} jar slots left.`}
        </p>
      </div>

      {unmatched && plans?.length === 0 && (
        <p className="rounded-lg border border-line bg-elevated px-4 py-3 text-[13px] text-fg-2">
          No needs recognised. Try words like rent, groceries, school, bills, medicine, emergency or savings — or add jars by hand below.
        </p>
      )}

      {plans && (
        <div className="space-y-3">
          {plans.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[560px] text-left text-[13px]">
                <thead className="text-xs text-fg-3">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2.5 font-medium">Jar</th>
                    <th className="px-4 py-2.5 font-medium">Trust tier</th>
                    <th className="px-4 py-2.5 font-medium">Split</th>
                    <th className="px-4 py-2.5 font-medium">Fast lane / 30d</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {plans.map((plan, i) => (
                    <tr key={i} className="border-b border-line last:border-0">
                      <td className="px-4 py-2.5">
                        <select className="field h-8 min-w-[150px]" value={plan.kind} onChange={(e) => update(i, { kind: e.target.value as JarKind })}>
                          {KINDS.map((k) => <option key={k} value={k}>{jarLabel(k)}</option>)}
                        </select>
                        {plan.matched.length > 0 && <p className="mt-1 text-[11px] text-fg-3">from “{plan.matched.join("”, “")}”</p>}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <select className="field h-8 w-[118px] shrink-0" value={plan.tier} title={TIER_HELP[plan.tier]} onChange={(e) => update(i, { tier: e.target.value as TrustTier })}>
                            {TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
                          </select>
                          <Pill tone={TIER_TONE[plan.tier]}>{plan.tier === "Locked" ? "OFW only" : plan.tier === "Everyday" ? "1-time OK" : "2-of-2"}</Pill>
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="relative w-20">
                          <input className="field h-8 pr-6" inputMode="numeric" value={plan.split} onChange={(e) => update(i, { split: Number(e.target.value.replace(/\D/g, "")) || 0 })} />
                          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-fg-3">%</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        {plan.tier === "Emergency" ? (
                          <div className="relative w-24">
                            <input className="field h-8 pr-12" inputMode="numeric" value={plan.fastLaneUsdc} onChange={(e) => update(i, { fastLaneUsdc: Number(e.target.value.replace(/\D/g, "")) || 0 })} />
                            <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-fg-3">USDC</span>
                          </div>
                        ) : (
                          <span className="text-fg-3">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button type="button" aria-label="Remove jar" className="rounded-md p-1.5 text-fg-3 hover:bg-elevated hover:text-blocked" onClick={() => setPlans((all) => (all ?? []).filter((_, j) => j !== i))}>
                          <Trash2 className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                variant="ghost"
                disabled={plans.length >= slotsLeft}
                onClick={() => setPlans((all) => [...(all ?? []), { kind: "Other", tier: "Everyday", split: 0, fastLaneUsdc: 0, matched: [] }])}
              >
                <Plus className="size-3.5" /> Add jar
              </Button>
              {plans.length > 0 && <span className={`num text-xs ${total === 100 ? "text-fg-3" : "text-pending"}`}>Split total {total}%{total !== 100 && " — adjust to 100% to save it as your default"}</span>}
            </div>
            <div className="flex items-center gap-3">
              <DemoKeyBadge />
              <Button variant="action" busy={progress !== null} disabled={plans.length === 0 || !config?.demoControls} onClick={create}>
                {progress ?? `Create ${plans.length} jar${plans.length === 1 ? "" : "s"} on-chain`}
              </Button>
            </div>
          </div>
          <p className="text-xs text-fg-3">
            Jars are permanent once created (up to {MAX_JARS} per vault). Payouts go to the family wallet; you can relink a jar's recipient later.
          </p>
        </div>
      )}
    </div>
  );
}
