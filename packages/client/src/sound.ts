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
  src.connect(filter).connect(g).connect(out(ac));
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
  osc.connect(g).connect(out(ac));
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

const vary = (x: number, amount = 0.08) => x * (1 + (Math.random() * 2 - 1) * amount);

/** A sharp contact click: very short, high-passed noise. */
function click(ac: AudioContext, at: number, gain: number, dur = 0.008) {
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  const hp = ac.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1800;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(hp).connect(g).connect(out(ac));
  src.start(at, Math.random() * 0.3);
  src.stop(at + dur + 0.01);
}

/**
 * The ring of a small hard tile: a few inharmonic partials that die away fast
 * (modal synthesis, roughly how a struck bar of bone or resin sounds).
 */
function ring(ac: AudioContext, at: number, partials: [freq: number, decay: number, gain: number][]) {
  for (const [freq, decay, gain] of partials) {
    const osc = ac.createOscillator();
    osc.frequency.value = freq;
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(g).connect(out(ac));
    osc.start(at);
    osc.stop(at + decay + 0.01);
  }
}

let master: { ac: AudioContext; node: AudioNode } | null = null;
/** Everything goes through a gentle compressor so stacked clicks never distort. */
function out(ac: AudioContext): AudioNode {
  if (master?.ac !== ac) {
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.attack.value = 0.002;
    comp.release.value = 0.12;
    comp.connect(ac.destination);
    master = { ac, node: comp };
  }
  return master.node;
}

export const sfx = {
  /**
   * A tile slapped down on a wooden table: a crack, the tile's short bony ring, the table's
   * low knock, then a smaller second clack as it bumps into the tile next to it.
   */
  play() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime + 0.005;
    const pitch = vary(1, 0.06);
    // The slap.
    click(ac, t, 0.9, 0.006);
    ring(ac, t, [
      [2350 * pitch, 0.055, 0.2],
      [3780 * pitch, 0.04, 0.13],
      [5420 * pitch, 0.028, 0.08],
      [7300 * pitch, 0.018, 0.04],
    ]);
    // The table under it.
    tone(ac, t, vary(150), 0.09, 0.42, 'sine', 70);
    burst(ac, t, 0.035, 700, 1.2, 0.18);
    // Knocking against the neighbouring tile.
    const t2 = t + vary(0.045, 0.3);
    click(ac, t2, 0.35, 0.005);
    ring(ac, t2, [
      [2900 * pitch, 0.03, 0.09],
      [4650 * pitch, 0.022, 0.05],
    ]);
  },
  /** One soft tick while pips are being counted. */
  count() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    click(ac, t, 0.18, 0.004);
    ring(ac, t, [[vary(1900, 0.03), 0.03, 0.05]]);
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
