function polarC(cx: number, cy: number, r: number, deg: number) {
  const a = ((deg - 90) * Math.PI) / 180;
  // Round to 3 decimals: Math.cos/sin are implementation-defined and differ in
  // the last ULP between Node (SSR) and the browser, causing hydration mismatches.
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return { x: round(cx + r * Math.cos(a)), y: round(cy + r * Math.sin(a)) };
}

/* concentric core rings + progress dial (Inbox = "stream" signature) */
export function CoreRings({
  size,
  progress,
  status,
}: {
  size: number;
  progress: number;
  status: string;
}) {
  const C = size / 2;
  const R = size * 0.37;
  const tickR = size * 0.345;
  const circ = 2 * Math.PI * R;
  const dash = circ * (progress || 0);
  const accent = status === "failed" ? "var(--st-fail)" : "var(--accent)";
  const TO = { transformOrigin: `${C}px ${C}px` };

  const ticks = Array.from({ length: 72 }).map((_, i) => {
    const big = i % 6 === 0;
    const p1 = polarC(C, C, tickR, i * 5);
    const p2 = polarC(C, C, big ? tickR - 10 : tickR - 5, i * 5);
    return (
      <line
        key={"t" + i}
        x1={p1.x}
        y1={p1.y}
        x2={p2.x}
        y2={p2.y}
        stroke="var(--accent)"
        strokeWidth={big ? 1.2 : 0.6}
        opacity={big ? 0.45 : 0.18}
      />
    );
  });

  return (
    <svg className="rings" viewBox={`0 0 ${size} ${size}`}>
      <g className="ring-rot" style={TO}>
        <circle
          cx={C}
          cy={C}
          r={R + 22}
          fill="none"
          stroke="var(--accent-line)"
          strokeWidth="1"
          strokeDasharray="2 12"
        />
      </g>
      <g className="ring-rot rev" style={TO}>
        <circle
          cx={C}
          cy={C}
          r={R + 12}
          fill="none"
          stroke="var(--accent-line)"
          strokeWidth="1.4"
          strokeDasharray={`${Math.round(R * 0.5)} ${Math.round(R * 2)}`}
          opacity="0.6"
        />
      </g>
      {ticks}
      <circle cx={C} cy={C} r={R} fill="none" stroke="oklch(1 0 0 / 0.06)" strokeWidth="3" />
      <circle
        cx={C}
        cy={C}
        r={R}
        fill="none"
        stroke={accent}
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={`${dash} ${circ}`}
        transform={`rotate(-90 ${C} ${C})`}
        style={{
          transition: "stroke-dasharray 0.6s ease",
          filter: "drop-shadow(0 0 calc(7px*var(--glow)) var(--accent))",
        }}
      />
      <circle cx={C} cy={C} r={R - 52} fill="none" stroke="var(--accent-line)" strokeWidth="1" opacity="0.35" />
    </svg>
  );
}
