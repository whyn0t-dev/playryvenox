import { memo } from "react";

// Deterministic pseudo-random so the skyline is stable between renders.
function rand(seed) {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

/**
 * The company, drawn: one more tower (and taller ones) at every stage.
 * Lit windows follow income, so an idle company still looks alive.
 */
function CompanySkyline({ stageIndex, towers, litRatio = 0.4 }) {
  const W = 400;
  const H = 180;
  const items = [];
  const n = towers;
  const slot = W / (n + 1);
  for (let i = 0; i < n; i++) {
    const r = rand(i + 1);
    const w = Math.max(26, slot * (0.55 + r * 0.25));
    const h = 40 + (stageIndex + 1) * 12 + r * 40 + (i === Math.floor(n / 2) ? 30 : 0);
    const x = slot * (i + 1) - w / 2;
    const y = H - h;
    const cols = Math.max(2, Math.floor(w / 9));
    const rows = Math.max(2, Math.floor(h / 12));
    const windows = [];
    for (let row = 0; row < rows; row++) {
      for (let c = 0; c < cols; c++) {
        const lit = rand(i * 100 + row * 10 + c) < litRatio;
        if (!lit) continue;
        windows.push(
          <rect key={`${row}-${c}`} x={x + 5 + c * ((w - 10) / cols)} y={y + 8 + row * 12} width={(w - 10) / cols - 3} height={5} rx={1} fill="#FFD23F" opacity={0.75} />
        );
      }
    }
    items.push(
      <g key={i}>
        <rect x={x} y={y} width={w} height={h} rx={3} fill={i % 2 ? "#282357" : "#2F2A66"} />
        {windows}
        {stageIndex >= 4 && i === Math.floor(n / 2) && (
          <rect x={x + w / 2 - 1.5} y={y - 22} width={3} height={22} fill="#A285FF" />
        )}
      </g>
    );
  }
  return (
    <svg className="company-skyline" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="skyFade" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#14123B" stopOpacity="0" />
          <stop offset="1" stopColor="#14123B" stopOpacity="0.85" />
        </linearGradient>
      </defs>
      {items}
      <rect x="0" y="0" width={W} height={H} fill="url(#skyFade)" />
      <rect x="0" y={H - 2} width={W} height={2} fill="#37316D" />
    </svg>
  );
}

export default memo(CompanySkyline);
