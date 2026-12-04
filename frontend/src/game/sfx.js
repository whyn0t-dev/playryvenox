/**
 * Tiny synthesized sound effects (Web Audio): no files to download, so the
 * portal build stays light. Muted unless enabled, and while an ad plays.
 */
let ctx = null;
let enabled = false;
let lastClick = 0;

export function setSfxEnabled(on) {
  enabled = !!on;
}

function audio() {
  if (!enabled) return null;
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  } catch (_) {
    return null;
  }
}

function tone(freq, { at = 0, dur = 0.08, type = "sine", gain = 0.08, slide = 0 } = {}) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + at;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  click() {
    const now = performance.now();
    if (now - lastClick < 35) return; // avoid a buzz on very fast clicking
    lastClick = now;
    tone(520 + Math.random() * 120, { dur: 0.06, type: "triangle", gain: 0.06, slide: 180 });
  },
  buy() {
    tone(660, { dur: 0.07, type: "square", gain: 0.035 });
    tone(990, { at: 0.06, dur: 0.1, type: "square", gain: 0.035 });
  },
  milestone() {
    [523, 659, 784, 1046].forEach((f, i) => tone(f, { at: i * 0.07, dur: 0.14, type: "triangle", gain: 0.07 }));
  },
  achievement() {
    [784, 988, 1175].forEach((f, i) => tone(f, { at: i * 0.09, dur: 0.18, type: "sine", gain: 0.08 }));
  },
  viral() {
    tone(300, { dur: 0.25, type: "sawtooth", gain: 0.05, slide: 900 });
  },
  error() {
    tone(180, { dur: 0.12, type: "square", gain: 0.03 });
  },
};
