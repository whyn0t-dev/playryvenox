const UNITS = [
  [1e15, "Q"],
  [1e12, "T"],
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];

export function formatNumber(num, digits = 2) {
  const n = Number(num) || 0;
  for (const [value, suffix] of UNITS) {
    if (Math.abs(n) >= value) return (n / value).toFixed(digits) + suffix;
  }
  return Math.floor(n).toLocaleString();
}

export const formatCost = (n) => formatNumber(n, 1);

export function formatRate(n) {
  const v = Number(n) || 0;
  return v >= 1000 ? formatNumber(v, 1) : v % 1 === 0 ? String(v) : v.toFixed(1);
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}:${String(s % 60).padStart(2, "0")}` : `${s}s`;
}
