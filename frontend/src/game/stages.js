// Company stages: the visible "my startup is growing" track (lifetime users).
export const STAGES = [
  { id: "garage", at: 0, towers: 1 },
  { id: "coworking", at: 1e4, towers: 2 },
  { id: "startup", at: 1e6, towers: 3 },
  { id: "scaleup", at: 1e8, towers: 4 },
  { id: "unicorn", at: 1e10, towers: 6 },
  { id: "tech_giant", at: 1e12, towers: 8 },
  { id: "global_empire", at: 1e14, towers: 10 },
  { id: "orbital", at: 1e16, towers: 12 },
];

export function stageFor(total) {
  let i = 0;
  while (i + 1 < STAGES.length && total >= STAGES[i + 1].at) i++;
  const cur = STAGES[i];
  const next = STAGES[i + 1] || null;
  // progress on a log scale so it moves at a steady pace
  const progress = next
    ? Math.max(0, Math.min(1, Math.log10(Math.max(1, total) / Math.max(1, cur.at)) / Math.log10(next.at / Math.max(1, cur.at))))
    : 1;
  return { index: i, stage: cur, next, progress };
}
