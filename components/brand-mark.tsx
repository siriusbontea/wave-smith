/**
 * components/brand-mark.tsx — the Wavesmith mark: a waveform rising off an
 * anvil-flat baseline, filled with the active look's accent gradient.
 * Inline SVG so it recolours with the look and needs no image request.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="ws-brand-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--primary)" />
          <stop offset="100%" stopColor="var(--ws-accent-2, var(--primary))" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#ws-brand-gradient)" />
      <g fill="var(--primary-foreground)">
        <rect x="6" y="13" width="3" height="8" rx="1.5" />
        <rect x="11" y="8" width="3" height="13" rx="1.5" />
        <rect x="16" y="11" width="3" height="10" rx="1.5" />
        <rect x="21" y="6" width="3" height="15" rx="1.5" />
        <rect x="5" y="23" width="22" height="2.5" rx="1.25" />
      </g>
    </svg>
  );
}
