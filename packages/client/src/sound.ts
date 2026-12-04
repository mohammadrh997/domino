/**
 * Game sounds, synthesised with Web Audio: no audio files to download or license.
 * Browsers only allow audio after the first tap or click, so the context starts on the first gesture.
 */

const MUTE_KEY = 'domino.muted';
let ctx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let muted = typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';
const listeners = new Set<(m: boolean) => void>();

function audio(): AudioContext | null {
  if (muted) return null;
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

if (typeof document !== 'undefined') {
  const unlock = () => {
    if (!muted) audio();
  };
  document.addEventListener('pointerdown', unlock, { once: true, capture: true });
  document.addEventListener('keydown', unlock, { once: true, capture: true });
}

export function isMuted() {
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  if (!m) audio();
  listeners.forEach((fn) => fn(m));
}

export function onMuteChange(fn: (m: boolean) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function noise(ac: AudioContext): AudioBuffer {
  if (!noiseBuffer) {
    noiseBuffer = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
    const d = noiseBuffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

/** A short burst of filtered noise. */
function burst(ac: AudioContext, at: number, dur: number, freq: number, q: number, gain: number, sweepTo?: number) {
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(freq, at);
  if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, at + dur);
  filter.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(at, Math.random() * 0.3);
  src.stop(at + dur + 0.02);
}

/** A plain tone with a soft attack and decay. */
function tone(ac: AudioContext, at: number, freq: number, dur: number, gain: number, type: OscillatorType = 'sine', glideTo?: number) {
  const osc = ac.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, at + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

const vary = (x: number, amount = 0.08) => x * (1 + (Math.random() * 2 - 1) * amount);

export const sfx = {
  /** A tile clacking down on the table. */
  play() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    burst(ac, t, 0.05, vary(2600), 1.4, 0.55);
    burst(ac, t + 0.012, 0.04, vary(4200), 2, 0.25);
    tone(ac, t, vary(190), 0.08, 0.35, 'triangle', 90);
  },
  /** Sliding a tile out of the boneyard. */
  draw() {
    const ac = audio();
    if (!ac) return;
    burst(ac, ac.currentTime, 0.16, 900, 0.9, 0.18, 2400);
  },
  /** A soft knock: someone passed. */
  pass() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    tone(ac, t, 240, 0.09, 0.2, 'sine', 150);
    tone(ac, t + 0.11, 240, 0.09, 0.16, 'sine', 150);
  },
  /** Your turn. */
  turn() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    tone(ac, t, 784, 0.35, 0.12);
    tone(ac, t + 0.09, 1175, 0.45, 0.1);
  },
  /** Picking up a tile. */
  pick() {
    const ac = audio();
    if (!ac) return;
    burst(ac, ac.currentTime, 0.03, 3200, 3, 0.15);
  },
  /** Clock running out. */
  tick(urgent = false) {
    const ac = audio();
    if (!ac) return;
    tone(ac, ac.currentTime, urgent ? 1320 : 990, 0.05, 0.12, 'square');
  },
  /** Your side won the round. */
  win() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    [523, 659, 784, 1047].forEach((f, i) => tone(ac, t + i * 0.09, f, 0.4, 0.12, 'triangle'));
  },
  /** The other side won the round. */
  lose() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    [440, 370, 294].forEach((f, i) => tone(ac, t + i * 0.13, f, 0.45, 0.11, 'triangle'));
  },
  /** You won the whole game. */
  fanfare() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    const notes = [523, 659, 784, 1047, 784, 1047, 1319];
    notes.forEach((f, i) => tone(ac, t + i * 0.11, f, i === notes.length - 1 ? 0.9 : 0.3, 0.12, 'triangle'));
  },
};

/** A short buzz on phones that support it. */
export function buzz(pattern: number | number[]) {
  if (muted) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}
