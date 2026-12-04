import type { Action, Mode } from './types';
import type { PlayerView } from './view';

/** Messages between the game server and the browser. */

export const TIMER_CHOICES = [0, 15, 30, 60] as const;

/** Quick reactions a player can pop up over their seat. Only these are sent on. */
export const REACTIONS = [
  '👍',
  '😂',
  '😮',
  '😎',
  '🔥',
  '😡',
  'Nice!',
  'Good game',
  'Hurry up 😅',
  'Oops!',
  'انت زمال ؟',
  'الله بالخير',
] as const;

export interface Reaction {
  seat: number;
  text: string;
  /** Unique per reaction, so the same one twice still shows twice. */
  id: number;
}

export interface SeatView {
  seat: number;
  name: string;
  kind: 'human' | 'bot' | 'empty';
  connected: boolean;
  isHost: boolean;
  isYou: boolean;
}

export interface LogLine {
  id: number;
  text: string;
}

export interface RoomView {
  code: string;
  mode: Mode;
  /** Seconds per turn, 0 = off. */
  timer: number;
  phase: 'lobby' | 'game';
  /** Your seat, or null if you're not seated. */
  you: number | null;
  isHost: boolean;
  seats: SeatView[];
  /** Your view of the game, while one is running. */
  game: PlayerView | null;
  /** Milliseconds left on the current turn's clock, if there is one. */
  turnRemainingMs: number | null;
  /** Seats that pressed "Next round". */
  ready: number[];
  log: LogLine[];
}

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface ClientToServer {
  'room:create': (p: { name: string; mode: Mode; timer: number }, ack: (r: Ack<{ code: string }>) => void) => void;
  'room:join': (p: { code: string; name: string }, ack: (r: Ack<{ seat: number }>) => void) => void;
  'room:leave': () => void;
  'room:seat': (p: { seat: number }, ack: (r: Ack) => void) => void;
  'room:settings': (p: { mode: Mode; timer: number }, ack: (r: Ack) => void) => void;
  'room:start': (ack: (r: Ack) => void) => void;
  'room:lobby': (ack: (r: Ack) => void) => void;
  'game:action': (p: { action: Action }, ack: (r: Ack) => void) => void;
  'game:ready': () => void;
  'game:again': (ack: (r: Ack) => void) => void;
  'game:react': (p: { text: string }) => void;
}

export interface ServerToClient {
  'room:state': (view: RoomView) => void;
  /** You are no longer in the room (you left, or the room closed). */
  'room:gone': (p: { reason: string }) => void;
  /** Someone in the room sent a quick reaction. */
  'room:reaction': (r: Reaction) => void;
}

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, 16) || 'Player';
}
