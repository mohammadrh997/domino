import { BOT_PHRASES } from './banter';
import type { BotLevel } from './bot';
import type { Action, Mode } from './types';
import type { PlayerView } from './view';

/** Messages between the game server and the browser. */

export const TIMER_CHOICES = [0, 15, 30, 45] as const;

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
  'الله بالخير',
  // The bots' lines, so people can say them too.
  ...BOT_PHRASES,
];

export interface Reaction {
  /** Seat, or a watcher's slot. */
  seat: number;
  text: string;
  /** Unique per reaction, so the same one twice still shows twice. */
  id: number;
}

/** A player's voice chat, when they've turned it on. */
export interface SeatVoice {
  muted: boolean;
  /**
   * Changes each time they join voice or change seat. Voice connections are made per session,
   * so a stale message from an earlier one is never mixed into a new connection.
   */
  session: number;
}

export interface SeatView {
  seat: number;
  name: string;
  kind: 'human' | 'bot' | 'empty';
  connected: boolean;
  isHost: boolean;
  isYou: boolean;
  /** In voice chat, or null. */
  voice: SeatVoice | null;
  /** The host muted them: they can't unmute until the host lets them. */
  hostMuted: boolean;
}

/**
 * Setting up a voice connection between two players. The server only passes these along;
 * the voice itself goes straight between the players' browsers.
 */
export type VoiceSignal =
  | { kind: 'description'; type: 'offer' | 'answer'; sdp: string }
  | { kind: 'candidate'; candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } };

/** Longest signal the server passes on (a description is a few KB). */
export const VOICE_SIGNAL_MAX = 16_000;

/** Watchers get slots after the seats (4–7 in every mode), used for voice and reactions. */
export const WATCHER_SLOT_BASE = 4;
export const MAX_WATCHERS = 4;

/** Someone watching the game instead of playing. */
export interface WatcherView {
  /** Their slot: WATCHER_SLOT_BASE and up. */
  slot: number;
  name: string;
  connected: boolean;
  isHost: boolean;
  isYou: boolean;
  voice: SeatVoice | null;
  hostMuted: boolean;
}

/** How long a player has to answer a watcher who asked to see their tiles. */
export const PEEK_ASK_MS = 15_000;

/** A watcher seeing a player's tiles (or asking to). */
export interface PeekView {
  /** The seat they're watching (or asked to watch). */
  seat: number;
  /** Still waiting for that player's answer. */
  asking: boolean;
}

/** A watcher asking to see your tiles, or one you let see them. */
export interface PeekerView {
  /** Their watcher slot. */
  slot: number;
  name: string;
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
  /** How well the bots filling empty seats play. */
  bots: BotLevel;
  /** Shown on the home page with its code (public), or with a lock and no code (private). */
  public: boolean;
  phase: 'lobby' | 'game';
  /** Your seat, or null if you're not seated. */
  you: number | null;
  /** You're watching instead of playing. */
  watching: boolean;
  /** Watching: whose tiles you see, or asked to see. */
  peek: PeekView | null;
  /** Playing: watchers asking to see your tiles. Only you see these. */
  peekRequests: PeekerView[];
  /** Playing: watchers who see your tiles. Only you see these. */
  peekers: PeekerView[];
  watchers: WatcherView[];
  isHost: boolean;
  seats: SeatView[];
  /**
   * Your view of the game, while one is running (a watcher's view if you're watching: from the
   * side of the player whose tiles you see, if one lets you).
   */
  game: PlayerView | null;
  /** Milliseconds left on the current turn's clock, if there is one. */
  turnRemainingMs: number | null;
  /** The full length of the current turn's clock (shorter for a player who keeps timing out). */
  turnTotalMs: number | null;
  /** Seats that pressed "Next round". */
  ready: number[];
  /** Between rounds, the turn the host wound the finished round back to (null: as it ended). */
  replayStep: number | null;
  log: LogLine[];
}

/** A room as the home page lists it. A private room's code is left out: you need it from a friend. */
export interface RoomSummary {
  /** Tells the rooms in the list apart (not the code). */
  id: number;
  /** Null for a private room. */
  code: string | null;
  public: boolean;
  host: string;
  mode: Mode;
  /** Seconds per turn, 0 = off. */
  timer: number;
  /** People sitting at the table. */
  players: number;
  /** Each seat in order: who's in it (a bot mid-game), or null if it's open. */
  table: ({ name: string; bot: boolean } | null)[];
  seats: number;
  watchers: number;
  phase: 'lobby' | 'game';
}

/** The error a removed player's page gets when it tries to come back in by itself. */
export const REMOVED_ERROR = 'The host removed you from this room';

/** A server the voice connections may use to find each other (STUN) or to pass the sound through (TURN). */
export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface ClientToServer {
  'room:create': (p: { name: string; mode: Mode; timer: number; bots?: BotLevel; public?: boolean }, ack: (r: Ack<{ code: string }>) => void) => void;
  /** Join a room: an open seat if there is one, otherwise you watch. `seat` is null when watching. */
  /** `rejoin`: the page coming back by itself after a dropped connection, not the player typing the code. */
  'room:join': (p: { code: string; name: string; rejoin?: boolean }, ack: (r: Ack<{ seat: number | null }>) => void) => void;
  'room:leave': () => void;
  /** Move to an open seat, or sit down from watching (mid-game: take over a bot). */
  'room:seat': (p: { seat: number }, ack: (r: Ack) => void) => void;
  /** Leave your seat and watch instead. */
  'room:watch': (ack: (r: Ack) => void) => void;
  'room:settings': (p: { mode: Mode; timer: number; bots?: BotLevel }, ack: (r: Ack) => void) => void;
  /** Host: show the room on the home page (public) or keep it to people with the code (private). Any time. */
  'room:visibility': (p: { public: boolean }, ack: (r: Ack) => void) => void;
  /** On the home page: send me the list of rooms, and keep it up to date (false: stop). */
  'rooms:watch': (on: boolean) => void;
  /** Host: take someone (seat or watcher slot) out of the room. They can come back with the code. */
  'room:kick': (p: { slot: number }, ack: (r: Ack) => void) => void;
  /** Host: mute someone's voice (or let them talk again). */
  'room:mute': (p: { slot: number; muted: boolean }, ack: (r: Ack) => void) => void;
  /** Host, between rounds: step everyone's view of the finished round (null: back to the end). */
  'room:replay': (p: { step: number | null }, ack: (r: Ack) => void) => void;
  'room:start': (ack: (r: Ack) => void) => void;
  'room:lobby': (ack: (r: Ack) => void) => void;
  /** A move. `slam`: the tile was banged down, this hard (0–1), so the tiles around it scatter for everyone. */
  'game:action': (p: { action: Action; slam?: number }, ack: (r: Ack) => void) => void;
  'game:ready': () => void;
  'game:again': (ack: (r: Ack) => void) => void;
  'game:react': (p: { text: string }) => void;
  /** Watcher: ask the player in `seat` to let you see their tiles (a bot's: straight away). */
  'peek:ask': (p: { seat: number }, ack: (r: Ack) => void) => void;
  /** Player: answer the watcher in `slot` who asked to see your tiles. */
  'peek:answer': (p: { slot: number; allow: boolean }, ack: (r: Ack) => void) => void;
  /** Player: stop the watcher in `slot` seeing your tiles. Watcher (no slot): stop watching them. */
  'peek:stop': (p: { slot?: number }, ack: (r: Ack) => void) => void;
  /** Join or leave voice chat, or mute yourself. */
  'voice:set': (p: { on: boolean; muted: boolean }) => void;
  /** For the player in seat (or watcher slot) `to`, in their voice session `session`. */
  'voice:signal': (p: { to: number; session: number; data: VoiceSignal }) => void;
  /** The relay servers for voice, for phones that can't reach each other directly. Empty: no relay. */
  'voice:relay': (ack: (r: Ack<{ iceServers: IceServer[] }>) => void) => void;
}

export interface ServerToClient {
  'room:state': (view: RoomView) => void;
  /** You are no longer in the room (you left, the host removed you, or the room closed). */
  'room:gone': (p: { reason: string }) => void;
  /** The rooms for the home page, sent after 'rooms:watch' and whenever they change. */
  'rooms:list': (rooms: RoomSummary[]) => void;
  /** Someone in the room sent a quick reaction. */
  'room:reaction': (r: Reaction) => void;
  /** The player in `seat` slammed their tile down (sent to everyone but them). */
  'room:slam': (p: { seat: number; id: number; power: number }) => void;
  /** From the player in seat `from`, in their voice session `session`. */
  'voice:signal': (p: { from: number; session: number; data: VoiceSignal }) => void;
}

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, 16) || 'Player';
}
