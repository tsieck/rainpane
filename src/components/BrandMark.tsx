import { useId } from 'react';

/**
 * Rainpane's mark: misted glass with one clear focus pane wiped into it, a few
 * beads of condensation. It is a small-size simplification of
 * the app icon drawn by scripts/generate-icons.mjs.
 */
export function BrandMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  const fog = `${id}-fog`;
  const pane = `${id}-pane`;
  const lamp = `${id}-lamp`;

  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={fog} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c4d6cb" />
          <stop offset="1" stopColor="#68847c" />
        </linearGradient>
        <linearGradient id={pane} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0c181b" />
          <stop offset="1" stopColor="#1c2e2e" />
        </linearGradient>
        <radialGradient id={lamp} cx="40" cy="25" r="10" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#e8c48a" stopOpacity=".5" />
          <stop offset="1" stopColor="#e8c48a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${fog})`} />
      <rect x="12" y="15" width="40" height="26" rx="8" fill={`url(#${pane})`} />
      <rect x="12" y="15" width="40" height="26" rx="8" fill={`url(#${lamp})`} />
      {/* Beads placed off-grid so they read as condensation, not fixings. */}
      <g fill="#101e20" fillOpacity=".5">
        <circle cx="46.5" cy="51.5" r="4.4" />
        <circle cx="20" cy="50" r="2.4" />
        <circle cx="30.5" cy="54.5" r="1.5" />
        <circle cx="7" cy="31" r="1.6" />
        <circle cx="57" cy="22" r="2" />
        <circle cx="24" cy="8.5" r="1.7" />
        <circle cx="45" cy="8" r="1.2" />
      </g>
      <g fill="#fcfdf8" fillOpacity=".92">
        <ellipse cx="45.1" cy="49.8" rx="1.1" ry=".7" />
        <ellipse cx="19.3" cy="49.1" rx=".6" ry=".4" />
        <ellipse cx="56.4" cy="21.2" rx=".5" ry=".35" />
      </g>
    </svg>
  );
}
