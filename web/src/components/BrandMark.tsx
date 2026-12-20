// RateJar symbol: the jar mark from web/public/brand/ratejar-logo.png, redrawn
// as vector shapes with no lettering. The wordmark is always live HTML text
// next to it (see <BrandLockup />), so it stays sharp at any size.
//
// Tones: "dark" (default) lifts the logo's deep emerald body (#134237) to the
// accessible brand emerald (#22A07B) so it reads on #0A0D12 / #11161F; "light"
// keeps the original #134237 for light backgrounds. The amber lid (#E08A2E) is
// the same in both.

const BODY = { dark: "#22A07B", light: "#134237" } as const;
const LID = "#E08A2E";

export function BrandMark({
  size = 28,
  tone = "dark",
  className = "",
  title,
}: {
  size?: number;
  tone?: keyof typeof BODY;
  className?: string;
  /** Accessible name; omit when the mark sits next to the "RateJar" text. */
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="290 192 444 444"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x="362" y="233" width="300" height="70" rx="18" transform="rotate(-8 512 268)" fill={LID} />
      <path
        d="M370 360H654C680 375 697 400 697 430V455C697 468 688 476 676 476H348C336 476 327 468 327 455V430C327 400 344 375 370 360Z"
        fill={BODY[tone]}
      />
      <path
        d="M357 512H668C678 512 684 522 680 532L657 592C648 614 628 627 604 627H420C396 627 376 614 367 592L344 532C340 522 347 512 357 512Z"
        fill={BODY[tone]}
      />
    </svg>
  );
}

/** Mark + live "RateJar" wordmark in the brand sans. */
export function BrandLockup({ size = 28, subtitle, className = "" }: { size?: number; subtitle?: string; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <BrandMark size={size} />
      <span className="flex flex-col">
        <span className="text-wordmark text-fg">RateJar</span>
        {subtitle && <span className="text-caption text-fg-3">{subtitle}</span>}
      </span>
    </span>
  );
}
