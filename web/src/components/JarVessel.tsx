// A jar drawn like the logo: amber lid, glass body, liquid that rises with the
// balance. `fill` is 0..1. Locked jars get a seal strap over the lid; the
// liquid level animates when the balance changes (unless reduced motion).

import { useId } from "react";

const BODY = "M36 30H84C100 34 108 46 108 62V118C108 134 98 144 82 144H38C22 144 12 134 12 118V62C12 46 20 34 36 30Z";
const TOP = 46; // highest liquid line (shoulder)
const BOTTOM = 143;

export function JarVessel({
  fill,
  tier,
  width = 96,
  fluid = false,
  label,
}: {
  fill: number;
  tier: "Locked" | "Everyday" | "Emergency";
  width?: number;
  /** Fill the parent's width instead of a fixed size. */
  fluid?: boolean;
  /** Accessible description, e.g. "Groceries, 40% of vault". */
  label?: string;
}) {
  const id = useId().replace(/:/g, "");
  const frac = Math.max(0, Math.min(1, fill));
  // Keep a visible sliver for any non-zero balance.
  const level = frac === 0 ? 0 : Math.max(0.04, frac);
  const height = (BOTTOM - TOP) * level;
  const y = BOTTOM - height;

  return (
    <svg
      width={fluid ? "100%" : width}
      height={fluid ? undefined : (width * 150) / 120}
      viewBox="0 0 120 150"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="block shrink-0"
    >
      <defs>
        <clipPath id={`jar-${id}`}>
          <path d={BODY} transform="translate(60 87) scale(0.94) translate(-60 -87)" />
        </clipPath>
      </defs>

      {/* glass */}
      <path d={BODY} className="fill-glass stroke-glass-line" strokeWidth="1.5" />

      {/* liquid */}
      <g clipPath={`url(#jar-${id})`}>
        <rect
          x="0"
          width="120"
          y={y}
          height={height}
          className="jar-liquid fill-liquid"
        />
        {level > 0 && <rect x="0" width="120" y={y} height="2" className="jar-liquid fill-liquid-top" />}
      </g>

      {/* measuring ticks */}
      {[0.25, 0.5, 0.75].map((t) => {
        const ty = BOTTOM - (BOTTOM - TOP) * t;
        return <line key={t} x1="96" x2={t === 0.5 ? 104 : 101} y1={ty} y2={ty} className="stroke-glass-line" strokeWidth="1.25" />;
      })}

      {/* glass sheen: a flat stroke, not a glow */}
      <path d="M22 70V112" className="stroke-fg" strokeOpacity="0.07" strokeWidth="4" strokeLinecap="round" />

      {/* neck + lid */}
      <rect x="38" y="22" width="44" height="10" rx="2" className="fill-glass stroke-glass-line" strokeWidth="1.5" />
      <rect x="30" y="8" width="60" height="16" rx="4" className="fill-lid" />
      <rect x="30" y="19" width="60" height="5" rx="2" fill="#000" fillOpacity="0.18" />

      {tier === "Locked" && (
        <g>
          <rect x="55" y="4" width="10" height="34" rx="2" className="fill-seal" />
          <circle cx="60" cy="16" r="2" className="fill-card" />
        </g>
      )}
    </svg>
  );
}

/** Inline jar icon for lists and tags (16–32 px): same lid, body and seal. */
export function JarGlyph({
  fill = 0.55,
  tier = "Everyday",
  size = 18,
  className = "",
}: {
  fill?: number;
  tier?: "Locked" | "Everyday" | "Emergency";
  size?: number;
  className?: string;
}) {
  const id = useId().replace(/:/g, "");
  const top = 10;
  const bottom = 26;
  const level = Math.max(0, Math.min(1, fill));
  const h = (bottom - top) * level;
  const body = "M8 7H16C19 7.5 21 9.5 21 12.5V22C21 24.5 19.5 26.5 17 26.5H7C4.5 26.5 3 24.5 3 22V12.5C3 9.5 5 7.5 8 7Z";
  return (
    <svg width={size} height={(size * 28) / 24} viewBox="0 0 24 28" aria-hidden="true" className={`inline-block shrink-0 ${className}`}>
      <defs>
        <clipPath id={`g-${id}`}>
          <path d={body} />
        </clipPath>
      </defs>
      <path d={body} className="fill-glass" />
      {h > 0 && <rect x="0" y={bottom + 0.5 - h} width="24" height={h} className="fill-liquid" clipPath={`url(#g-${id})`} />}
      <path d={body} fill="none" className="stroke-glass-line" strokeWidth="1.25" />
      <rect x="5.5" y="2" width="13" height="4.5" rx="1.2" className="fill-lid" />
      {tier === "Locked" && <rect x="11" y="0.5" width="2.2" height="9" rx="0.6" className="fill-seal" />}
    </svg>
  );
}
