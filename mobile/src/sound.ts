import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useSyncExternalStore } from 'react';
import { loadMuted, saveMuted } from './storage';

/**
 * The game's sounds. On the website they're made on the fly; here they're the same sounds,
 * recorded from the website into small files (and the real clack for flipping a tile).
 */
const FILES = {
  play: require('../assets/sounds/play.wav'),
  slam: require('../assets/sounds/slam.wav'),
  knock: require('../assets/sounds/knock.wav'),
  draw: require('../assets/sounds/draw.wav'),
  count: require('../assets/sounds/count.wav'),
  deal: require('../assets/sounds/deal.wav'),
  turn: require('../assets/sounds/turn.wav'),
  pick: require('../assets/sounds/pick.wav'),
  tick: require('../assets/sounds/tick.wav'),
  tickUrgent: require('../assets/sounds/tick-urgent.wav'),
  win: require('../assets/sounds/win.wav'),
  lose: require('../assets/sounds/lose.wav'),
  fanfare: require('../assets/sounds/fanfare.wav'),
  flip: require('../assets/sounds/flip.wav'),
} as const;

type Name = keyof typeof FILES;

/** Sounds that can come quickly one after another get a few players, so they overlap instead of cutting off. */
const COPIES: Partial<Record<Name, number>> = { play: 3, count: 3, deal: 3, flip: 2, pick: 2, tick: 2 };

const pools = new Map<Name, { players: AudioPlayer[]; next: number }>();
let muted = false;
const listeners = new Set<() => void>();

export async function initSound(): Promise<void> {
  muted = await loadMuted();
  try {
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' });
  } catch {
    /* plays anyway */
  }
  for (const name of Object.keys(FILES) as Name[]) {
    const players = Array.from({ length: COPIES[name] ?? 1 }, () => createAudioPlayer(FILES[name]));
    pools.set(name, { players, next: 0 });
  }
  listeners.forEach((fn) => fn());
}

/** A little random variation, so repeated sounds don't sound like a machine. */
const vary = (x: number, amount: number) => x * (1 + (Math.random() * 2 - 1) * amount);

function play(name: Name, rate = 1, volume = 1) {
  if (muted) return;
  const pool = pools.get(name);
  if (!pool) return;
  const p = pool.players[pool.next]!;
  pool.next = (pool.next + 1) % pool.players.length;
  try {
    p.volume = volume;
    if (rate !== 1) p.setPlaybackRate(rate);
    void p.seekTo(0);
    p.play();
  } catch {
    /* a sound failing never stops the game */
  }
}

export const sfx = {
  play: () => play('play', vary(1, 0.06)),
  slam: () => play('slam'),
  knock: () => play('knock'),
  pass: () => play('knock'),
  draw: () => play('draw'),
  count: () => play('count', vary(1, 0.03)),
  deal: () => play('deal', vary(1, 0.12)),
  turn: () => play('turn'),
  pick: () => play('pick'),
  tick: (urgent = false) => play(urgent ? 'tickUrgent' : 'tick'),
  win: () => play('win'),
  lose: () => play('lose'),
  fanfare: () => play('fanfare'),
  /** The clack lands as the turning tile comes down against the others. */
  flip: () => setTimeout(() => play('flip', vary(1, 0.04)), 200),
};

export function setMuted(m: boolean) {
  muted = m;
  saveMuted(m);
  listeners.forEach((fn) => fn());
}

export function useMuted(): [boolean, (m: boolean) => void] {
  const m = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => muted,
  );
  return [m, setMuted];
}
