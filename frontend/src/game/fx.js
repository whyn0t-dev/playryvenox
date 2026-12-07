/**
 * Small visual effects drawn straight into the DOM with the Web Animations API
 * (no React re-render per particle): click bursts, confetti, "bump" pulses.
 * Everything is skipped when the player prefers reduced motion.
 */

const reduced = () => typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let layer = null;
function getLayer() {
  if (layer && document.body.contains(layer)) return layer;
  layer = document.createElement("div");
  layer.className = "fx-layer";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  return layer;
}

let live = 0;
const MAX_LIVE = 140; // keep low-end phones smooth

function particle(className, x, y, keyframes, options, style = {}, text = "") {
  if (live >= MAX_LIVE) return;
  const el = document.createElement("div");
  el.className = className;
  if (text) el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  Object.assign(el.style, style);
  getLayer().appendChild(el);
  live++;
  const anim = el.animate(keyframes, { fill: "forwards", ...options });
  const done = () => {
    live--;
    el.remove();
  };
  anim.onfinish = done;
  anim.oncancel = done;
}

const BURST_COLORS = ["#FFD23F", "#FF6E9A", "#34DFA2", "#A285FF", "#FFFFFF"];

/** Little "users" flying out of a tap. */
export function burst(x, y, { count = 6, frenzy = false } = {}) {
  if (reduced()) return;
  const n = frenzy ? count + 4 : count;
  for (let i = 0; i < n; i++) {
    const angle = (Math.PI * 2 * i) / n + Math.random() * 0.6;
    const dist = 40 + Math.random() * 50;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist - 30;
    const size = 6 + Math.random() * 6;
    const color = frenzy ? (i % 2 ? "#FF6E9A" : "#FFD23F") : BURST_COLORS[i % BURST_COLORS.length];
    particle(
      i % 3 === 0 ? "fx-user" : "fx-dot",
      x,
      y,
      [
        { transform: "translate(-50%, -50%) scale(0.6)", opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1)`, opacity: 1, offset: 0.55 },
        { transform: `translate(calc(-50% + ${dx * 1.15}px), calc(-50% + ${dy + 40}px)) scale(0.4)`, opacity: 0 },
      ],
      { duration: 650 + Math.random() * 200, easing: "cubic-bezier(.2,.8,.3,1)" },
      { width: `${size}px`, height: `${size}px`, "--c": color, background: color }
    );
  }
}

const CONFETTI = ["#FFD23F", "#FF6E9A", "#34DFA2", "#A285FF", "#7FB2FF"];
let lastConfetti = 0;

/** Confetti rain over the whole screen (stage up, funding round, new region…). */
export function confetti({ amount = 70 } = {}) {
  if (reduced()) return;
  const now = Date.now();
  if (now - lastConfetti < 600) return;
  lastConfetti = now;
  const w = window.innerWidth;
  const h = window.innerHeight;
  for (let i = 0; i < amount; i++) {
    const x = Math.random() * w;
    const drift = (Math.random() - 0.5) * 160;
    const rot = (Math.random() - 0.5) * 900;
    particle(
      "fx-confetti",
      x,
      -20,
      [
        { transform: "translate(0, 0) rotate(0deg)", opacity: 1 },
        { transform: `translate(${drift}px, ${h + 40}px) rotate(${rot}deg)`, opacity: 0.9 },
      ],
      { duration: 1600 + Math.random() * 1400, delay: Math.random() * 350, easing: "cubic-bezier(.25,.6,.5,1)" },
      { background: CONFETTI[i % CONFETTI.length], width: `${6 + Math.random() * 5}px`, height: `${9 + Math.random() * 7}px` }
    );
  }
}

/** Quick scale pulse on an element (counter, cards…). */
export function bump(el, scale = 1.06) {
  if (!el || reduced() || !el.animate) return;
  el.animate([{ transform: "scale(1)" }, { transform: `scale(${scale})` }, { transform: "scale(1)" }], { duration: 160, easing: "ease-out" });
}

/** Floating text that rises from an element ("+1", "×2!"). */
export function floatText(el, text, { color = "#34DFA2", big = false } = {}) {
  if (!el || reduced()) return;
  const r = el.getBoundingClientRect();
  particle(
    big ? "fx-text fx-text--big" : "fx-text",
    r.left + r.width / 2,
    r.top + r.height / 2,
    [
      { transform: "translate(-50%, -50%) scale(0.7)", opacity: 0 },
      { transform: "translate(-50%, -90%) scale(1.1)", opacity: 1, offset: 0.25 },
      { transform: "translate(-50%, -190%) scale(1)", opacity: 0 },
    ],
    { duration: big ? 1300 : 900, easing: "ease-out" },
    { color },
    text
  );
}
