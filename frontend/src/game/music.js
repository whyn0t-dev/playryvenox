/**
 * Background music, generated live with Web Audio: a relaxed lo-fi loop
 * (pads, electric-piano arpeggio, bass, soft drums). No audio files, so the
 * portal build stays small. Starts on the first tap (browser autoplay rules),
 * pauses when the tab is hidden, during ads and when the platform mutes.
 */

const BPM = 86;
const BEAT = 60 / BPM;
const STEP = BEAT / 2; // eighth notes
const VOLUME = 0.16;

// Fmaj7 – Em7 – Dm7 – Cmaj7 (then a variation with Am7), two bars each
const PROGRESSIONS = [
  [
    { root: 41, notes: [53, 57, 60, 64] },
    { root: 40, notes: [52, 55, 59, 62] },
    { root: 38, notes: [50, 53, 57, 60] },
    { root: 36, notes: [48, 52, 55, 59] },
  ],
  [
    { root: 41, notes: [53, 57, 60, 64] },
    { root: 43, notes: [55, 59, 62, 65] },
    { root: 45, notes: [57, 60, 64, 67] },
    { root: 40, notes: [52, 55, 59, 62] },
  ],
];

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

let ctx = null;
let master = null;
let wanted = false; // the player's music setting
let blocked = false; // ad playing / platform mute
let hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
let started = false;
let timer = null;
let nextTime = 0;
let step = 0;
let intensity = 0; // 0 normal, 1 frenzy
let noise = null;

function ensureContext() {
  if (ctx) return ctx;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  } catch (_) {
    return null;
  }
  master = ctx.createGain();
  master.gain.value = 0;
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 5200;
  master.connect(lowpass).connect(ctx.destination);
  // a short white-noise buffer for the hi-hats
  noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.2), ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return ctx;
}

function env(gainNode, t, peak, attack, release) {
  gainNode.gain.setValueAtTime(0.0001, t);
  gainNode.gain.exponentialRampToValueAtTime(peak, t + attack);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
}

function pad(notes, t, dur) {
  notes.forEach((n, i) => {
    [-6, 6].forEach((detune) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const f = ctx.createBiquadFilter();
      o.type = "triangle";
      o.frequency.value = midi(n);
      o.detune.value = detune;
      f.type = "lowpass";
      f.frequency.value = 1400;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.035 - i * 0.004, t + 0.6);
      g.gain.setValueAtTime(0.035 - i * 0.004, t + dur - 0.5);
      g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.3);
      o.connect(f).connect(g).connect(master);
      o.start(t);
      o.stop(t + dur + 0.4);
    });
  });
}

function keys(n, t, vel = 1) {
  const o = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sine";
  o2.type = "sine";
  o.frequency.value = midi(n);
  o2.frequency.value = midi(n) * 2.001; // bell-like overtone
  const g2 = ctx.createGain();
  g2.gain.value = 0.25;
  o.connect(g);
  o2.connect(g2).connect(g);
  g.connect(master);
  env(g, t, 0.07 * vel, 0.01, 0.9);
  o.start(t);
  o2.start(t);
  o.stop(t + 1);
  o2.stop(t + 1);
}

function bass(n, t, dur) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sine";
  o.frequency.value = midi(n);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function kick(t) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(120, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
  env(g, t, 0.28, 0.005, 0.25);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.3);
}

function hat(t, vel = 1) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 7000;
  const g = ctx.createGain();
  env(g, t, 0.035 * vel, 0.002, 0.05);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + 0.08);
}

function snap(t) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = 1800;
  const g = ctx.createGain();
  env(g, t, 0.08, 0.002, 0.12);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + 0.15);
}

// the arpeggio pattern, by eighth note inside a bar (index into chord notes, -1 = rest)
const ARP = [0, 2, 1, 3, -1, 2, 3, 1];

function schedule(t) {
  const bar = Math.floor(step / 8);
  const inBar = step % 8;
  const prog = PROGRESSIONS[Math.floor(bar / 8) % PROGRESSIONS.length];
  const chord = prog[Math.floor(bar / 2) % prog.length];

  if (inBar === 0 && bar % 2 === 0) pad(chord.notes, t, STEP * 16);
  if (inBar === 0 || inBar === 4) bass(chord.root, t, STEP * 3.5);
  if (inBar === 6 && bar % 2 === 1) bass(chord.root + 7, t, STEP * 1.5);

  const a = ARP[inBar];
  // the arpeggio rests on some bars so the loop breathes
  if (a >= 0 && bar % 4 !== 3) keys(chord.notes[a] + 12, t + (inBar % 2 ? 0.02 : 0), inBar % 2 ? 0.7 : 1);

  if (inBar === 0 || inBar === 5) kick(t);
  if (inBar === 4) snap(t);
  if (inBar % 2 === 1 || intensity > 0) hat(t, inBar % 2 ? 1 : 0.5);
}

function tick() {
  if (!ctx) return;
  while (nextTime < ctx.currentTime + 0.25) {
    schedule(nextTime);
    nextTime += STEP * (intensity > 0 ? 0.85 : 1);
    step++;
  }
}

function apply() {
  const shouldPlay = wanted && !blocked && !hidden && started;
  if (!ctx) {
    if (shouldPlay) ensureContext();
    if (!ctx) return;
  }
  const now = ctx.currentTime;
  master.gain.cancelScheduledValues(now);
  master.gain.setValueAtTime(master.gain.value, now);
  if (shouldPlay) {
    if (ctx.state === "suspended") ctx.resume();
    if (!timer) {
      nextTime = ctx.currentTime + 0.1;
      timer = setInterval(tick, 50);
    }
    master.gain.linearRampToValueAtTime(VOLUME, now + 1.5);
  } else {
    master.gain.linearRampToValueAtTime(0, now + 0.4);
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }
}

/** Turn the music setting on/off. */
export function setMusicEnabled(on) {
  wanted = !!on;
  apply();
}

/** Ads and the platform's mute setting silence the music without changing the setting. */
export function setMusicBlocked(on) {
  blocked = !!on;
  apply();
}

/** 1 during a frenzy: slightly faster, busier drums. */
export function setMusicIntensity(level) {
  intensity = level ? 1 : 0;
}

if (typeof window !== "undefined") {
  // browsers only allow audio after a user gesture
  const unlock = () => {
    started = true;
    apply();
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  };
  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);
  document.addEventListener("visibilitychange", () => {
    hidden = document.visibilityState === "hidden";
    apply();
  });
}
