// RateJar symbol: the jar from web/public/brand/ratejar-logo.png redrawn as
// three vector shapes with no lettering: the tilted amber lid, the shoulder
// band and the base band. The wordmark is always live HTML text next to it
// (<BrandLockup />), so it stays sharp at any size and in either theme.
//
// Colour: the body follows the theme (--rj-mark: logo emerald #134237 on
// light, lifted to #2FB38A on dark); the lid is always the logo amber.
// `tone` pins one of them where the surface is fixed (e.g. the favicon tile).
//
// Motion (see index.css): "intro" sets the bands down, drops the lid and
// draws the rate line through the gap between the bands once; "loop" is the
// quieter repeating version used by <Loader />. Reduced motion shows the mark
// at rest.

const BODY = { auto: "var(--rj-mark)", dark: "#2FB38A", light: "#134237" } as const;
const LID = "#E08A2E";

export function BrandMark({
  size = 28,
  tone = "auto",
  motion,
  className = "",
  title,
}: {
  size?: number;
  tone?: keyof typeof BODY;
  motion?: "intro" | "loop";
  className?: string;
  /** Accessible name; omit when the mark sits next to the "RateJar" text. */
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="290 192 444 444"
      className={`rj-mark ${motion ? `rj-mark--${motion}` : ""} shrink-0 ${className}`}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      xmlns="http://www.w3.org/2000/svg"
    >
      <g className="rj-part rj-lid">
        <rect x="362" y="233" width="300" height="70" rx="18" transform="rotate(-8 512 268)" fill={LID} />
      </g>
      <g className="rj-part rj-shoulder">
        <path
          d="M370 360H654C680 375 697 400 697 430V455C697 468 688 476 676 476H348C336 476 327 468 327 455V430C327 400 344 375 370 360Z"
          style={{ fill: BODY[tone] }}
        />
      </g>
      <g className="rj-part rj-base">
        <path
          d="M357 512H668C678 512 684 522 680 532L657 592C648 614 628 627 604 627H420C396 627 376 614 367 592L344 532C340 522 347 512 357 512Z"
          style={{ fill: BODY[tone] }}
        />
      </g>
      {motion && (
        // The rate line: it runs through the gap between the two bands.
        <line className="rj-rate" x1="300" x2="724" y1="494" y2="494" stroke={LID} strokeWidth="14" strokeLinecap="round" pathLength={1} />
      )}
    </svg>
  );
}

/** Mark + live "RateJar" wordmark in the brand sans. */
export function BrandLockup({
  size = 28,
  subtitle,
  className = "",
}: {
  size?: number;
  subtitle?: string;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`} translate="no">
      <BrandMark size={size} />
      <span className="flex flex-col">
        <span className="text-wordmark text-fg">RateJar</span>
        {subtitle && <span className="text-caption text-fg-3">{subtitle}</span>}
      </span>
    </span>
  );
}
