import type { CSSProperties, ReactNode } from "react";

const ICON_PATHS: Record<string, ReactNode> = {
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <path d="M3.5 6.5l8.5 6 8.5-6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4.5" width="18" height="16" rx="1.5" />
      <path d="M3 9h18M8 3v4M16 3v4" />
    </>
  ),
  coin: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v10M9.5 9.5h4a1.6 1.6 0 010 3.2h-3a1.6 1.6 0 000 3.2H15" />
    </>
  ),
  share: (
    <>
      <circle cx="6" cy="12" r="2.4" />
      <circle cx="17" cy="6" r="2.4" />
      <circle cx="17" cy="18" r="2.4" />
      <path d="M8.2 11l6.6-3.6M8.2 13l6.6 3.6" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1" />
      <rect x="13" y="4" width="7" height="7" rx="1" />
      <rect x="4" y="13" width="7" height="7" rx="1" />
      <rect x="13" y="13" width="7" height="7" rx="1" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0014 0M12 18v3M8.5 21h7" />
    </>
  ),
  arrowL: <path d="M15 5l-7 7 7 7" />,
  reset: <path d="M4 12a8 8 0 108-8 8 8 0 00-6 2.7M4 4v3.5h3.5" />,
  check: <path d="M5 12l4 4 10-10" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  edit: (
    <>
      <path d="M4 20l4-1L19 8a2 2 0 00-3-3L5 16z" />
      <path d="M14 7l3 3" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9v6h4l5 4V5L8 9z" />
      <path d="M16 9a4 4 0 010 6M18.5 7a7 7 0 010 10" />
    </>
  ),
  mute: (
    <>
      <path d="M4 9v6h4l5 4V5L8 9z" />
      <path d="M16 9l5 6M21 9l-5 6" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6M20 4l-9 9" />
      <path d="M18 13v5a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h5" />
    </>
  ),
  cpu: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="1.5" />
      <path d="M10 4v3M14 4v3M10 17v3M14 17v3M4 10h3M4 14h3M17 10h3M17 14h3" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  sw = 1.6,
  style,
  className,
}: {
  name: string;
  size?: number;
  sw?: number;
  style?: CSSProperties;
  className?: string;
}) {
  const p = ICON_PATHS[name] || ICON_PATHS.cpu;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      className={className}
    >
      {p}
    </svg>
  );
}

/* arc-reactor brand mark */
export function ArcMark({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" fill="none">
      <circle cx="28" cy="28" r="26" stroke="var(--accent-line)" strokeWidth="1" />
      <circle cx="28" cy="28" r="20" stroke="var(--accent)" strokeWidth="1" opacity="0.5" />
      <g stroke="var(--accent)" strokeWidth="1.4" opacity="0.85">
        {Array.from({ length: 8 }).map((_, i) => {
          const a = (i / 8) * Math.PI * 2;
          return (
            <line
              key={i}
              x1={28 + Math.cos(a) * 11}
              y1={28 + Math.sin(a) * 11}
              x2={28 + Math.cos(a) * 18}
              y2={28 + Math.sin(a) * 18}
            />
          );
        })}
      </g>
      <circle cx="28" cy="28" r="9" fill="var(--accent-ghost)" stroke="var(--accent)" strokeWidth="1.6" />
      <circle
        cx="28"
        cy="28"
        r="3.5"
        fill="var(--accent)"
        style={{ filter: "drop-shadow(0 0 8px var(--accent))" }}
      />
    </svg>
  );
}
