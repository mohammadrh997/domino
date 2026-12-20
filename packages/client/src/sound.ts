/**
 * Game sounds, synthesised with Web Audio: no audio files to download or license.
 * Browsers only allow audio after the first tap or click, so the context starts on the first gesture.
 */

const MUTE_KEY = 'domino.muted';
let ctx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let muted = typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';
const listeners = new Set<(m: boolean) => void>();

/** A running audio context keeps the phone's sound hardware awake: let it sleep between sounds. */
const SLEEP_AFTER_MS = 6000;
let sleepTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * In voice chat the call keeps the sound hardware on anyway, and on iPhone putting the sounds to
 * sleep and waking them every few seconds while the mic is on reshuffles the phone's sound setup.
 */
let keepAwake = false;
function sleepSoon() {
  clearTimeout(sleepTimer);
  if (keepAwake) return;
  sleepTimer = setTimeout(() => {
    if (ctx?.state === 'running' && !keepAwake) void ctx.suspend();
  }, SLEEP_AFTER_MS);
}

/**
 * Not playing, and not because we put it to sleep: the phone took the sound away (on iPhone a
 * notification, Siri, a call ringing, Control Center: the state is then "interrupted").
 */
function cutOff(ac: AudioContext): boolean {
  return ac.state !== 'running' && ac.state !== 'closed' && ((ac.state as string) === 'interrupted' || keepAwake);
}

/** Start the sound again. Phones may refuse until the next tap, which tries again (see below). */
function wake(ac: AudioContext) {
  if (ac.state !== 'running' && ac.state !== 'closed') void ac.resume().catch(() => {});
}

function audio(): AudioContext | null {
  if (muted) return null;
  try {
    if (!ctx) {
      const ac = new AudioContext();
      ctx = ac;
      // Fetch the recordings now (if there are any), so even the first one plays the real sound.
      loadSample(ac, 'play');
      loadSample(ac, 'flip');
      // Taken away while you're still here: take it back right away.
      ac.onstatechange = () => {
        if (!muted && document.visibilityState === 'visible' && cutOff(ac)) wake(ac);
      };
    }
    // Sounds scheduled while it wakes up play as soon as it's running.
    wake(ctx);
    sleepSoon();
    return ctx;
  } catch {
    return null;
  }
}

/** Make sure the sound is running, from inside a touch (phones only let it start then). */
export function wakeSound() {
  if (!muted) audio();
}

/** Voice chat on or off: keep the game sounds awake while it's on. */
export function setKeepAwake(on: boolean) {
  keepAwake = on;
  if (on && ctx && !muted) wake(ctx);
  else sleepSoon();
}

if (typeof document !== 'undefined') {
  const unlock = () => {
    if (!muted) audio();
  };
  document.addEventListener('pointerdown', unlock, { once: true, capture: true });
  document.addEventListener('keydown', unlock, { once: true, capture: true });
  // After the phone cut the sound off, a tap anywhere (or coming back to the page) brings it back.
  const recover = () => {
    if (!muted && ctx && document.visibilityState === 'visible' && cutOff(ctx)) wake(ctx);
  };
  document.addEventListener('pointerdown', recover, { capture: true });
  document.addEventListener('touchend', recover, { capture: true });
  document.addEventListener('visibilitychange', recover);
  window.addEventListener('pageshow', recover);
}

export function isMuted() {
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  if (m && ctx?.state === 'running') void ctx.suspend();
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

/**
 * Noise ringing through a narrow band-pass filter: the short, woody "tock" of a hard
 * little block. Real impacts are noisy, not pure tones, which is why this sounds less
 * electronic than sine partials.
 */
function resonance(ac: AudioContext, at: number, freq: number, q: number, decay: number, gain: number) {
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  src.connect(bp).connect(g).connect(out(ac));
  src.start(at, Math.random() * 0.3);
  src.stop(at + decay + 0.02);
}

/** A low, dull knock: low-passed noise, the table top taking the hit. */
function thud(ac: AudioContext, at: number, freq: number, decay: number, gain: number) {
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = freq;
  lp.Q.value = 2.5;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  src.connect(lp).connect(g).connect(out(ac));
  src.start(at, Math.random() * 0.3);
  src.stop(at + decay + 0.02);
}

/** One hard tile-on-tile contact. `size` 1 is a full slap, smaller is a light tap. */
function clack(ac: AudioContext, at: number, pitch: number, size: number) {
  click(ac, at, 0.45 * size, 0.003);
  resonance(ac, at, 2050 * pitch, 14, 0.045, 4 * size);
  resonance(ac, at, 3250 * pitch, 16, 0.032, 2.6 * size);
  resonance(ac, at, 4900 * pitch, 18, 0.022, 1.4 * size);
}

/**
 * Real recordings in /sounds, where there are some (otherwise the synthesised sounds play):
 * play.mp3 for a tile played (optional), flip.wav for a tile turned in your hand.
 */
const SAMPLE_FILES: Record<string, string> = { play: 'play.mp3', flip: 'flip.wav' };
const samples = new Map<string, AudioBuffer | null>();
function loadSample(ac: AudioContext, name = 'play') {
  if (samples.has(name)) return;
  samples.set(name, null);
  fetch(`/sounds/${SAMPLE_FILES[name] ?? `${name}.mp3`}`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
    .then((b) => ac.decodeAudioData(b))
    .then((buf) => samples.set(name, buf))
    .catch(() => {});
}
/** Play a recording from /sounds if there is one; false if not (yet). */
function playSample(ac: AudioContext, name: string, at: number, rate = 1): boolean {
  loadSample(ac, name);
  const buf = samples.get(name);
  if (!buf) return false;
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  src.connect(out(ac));
  src.start(at);
  return true;
}

/** Say a word out loud with the device's own voice. */
function say(text: string) {
  if (muted || typeof speechSynthesis === 'undefined') return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.05;
    u.pitch = 0.9;
    u.volume = 0.9;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch {
    /* no voice on this device */
  }
}

export const sfx = {
  /**
   * A tile slapped down onto the line: a hard clack against the tile it joins, the table's dull
   * knock underneath, and often a tiny second tap as it settles.
   */
  play() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime + 0.005;
    if (playSample(ac, 'play', t, vary(1, 0.05))) return;
    const pitch = vary(1, 0.07);
    clack(ac, t, pitch, 1);
    thud(ac, t, 220, 0.07, 2.2);
    if (Math.random() < 0.7) clack(ac, t + vary(0.028, 0.35), pitch * 1.04, 0.32);
  },
  /** A tile slammed down: a heavy knock on the table, then the other tiles rattling as they jump. */
  slam() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime + 0.005;
    thud(ac, t, 90, 0.22, 7);
    thud(ac, t, 170, 0.12, 4);
    clack(ac, t, vary(0.85, 0.05), 1.8);
    // The knocked tiles clattering as they land.
    for (let i = 0; i < 9; i++) clack(ac, t + 0.04 + i * vary(0.03, 0.5), vary(1.1, 0.15), Math.max(0.08, 0.45 - i * 0.04));
  },
  /** Knock knock on the table: the way players pass in real life. */
  knock() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    for (const dt of [0, 0.16]) {
      thud(ac, t + dt, 320, 0.09, 3);
      resonance(ac, t + dt, 900, 6, 0.05, 1.5);
    }
  },
  /** Someone passed: knock on the table and say it. */
  pass() {
    sfx.knock();
    setTimeout(() => say('Pass'), 280);
  },
  /** Sliding a tile out of the boneyard. */
  draw() {
    const ac = audio();
    if (!ac) return;
    burst(ac, ac.currentTime, 0.16, 900, 0.9, 0.18, 2400);
  },
  /** One soft tick while pips are being counted. */
  count() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    click(ac, t, 0.18, 0.004);
    ring(ac, t, [[vary(1900, 0.03), 0.03, 0.05]]);
  },
  /** A tile sliding across the table as it is dealt. */
  deal() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    burst(ac, t, 0.06, vary(1800, 0.15), 1.4, 0.07, 3200);
    click(ac, t + 0.05, 0.12, 0.004);
  },
  /** Your turn. */
  turn() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    tone(ac, t, 784, 0.35, 0.12);
    tone(ac, t + 0.09, 1175, 0.45, 0.1);
  },
  /**
   * Turning a tile end over end in your hand: a light lift, then it taps down against the
   * tiles beside it (and settles with a tiny second tap).
   */
  flip() {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime;
    // The recorded clack, as the turning tile comes down against the others.
    if (playSample(ac, 'flip', t + 0.2, vary(1, 0.04))) return;
    burst(ac, t, 0.03, 3000, 3, 0.1);
    const pitch = vary(1.15, 0.06);
    clack(ac, t + 0.26, pitch, 0.38);
    clack(ac, t + 0.26 + vary(0.035, 0.3), pitch * 1.05, 0.14);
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
