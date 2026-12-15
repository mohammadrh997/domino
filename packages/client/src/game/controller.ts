import type { Action, LogLine, PlayerView, Reaction } from '@domino/engine';
import type { HostControls } from './HostMenu';

/** Another player's voice chat, as you see it. */
export interface SeatVoiceUi {
  /** They muted their own mic. */
  muted: boolean;
  speaking: boolean;
  /** You muted them, for yourself. */
  silenced: boolean;
  /** Their voice is connected to you. */
  linked: boolean;
}

/** Voice chat controls (online games only). */
export interface VoiceUi {
  supported: boolean;
  joined: boolean;
  joining: boolean;
  muted: boolean;
  /** The host muted you. */
  hostMuted: boolean;
  /** You're talking right now. */
  speaking: boolean;
  /** Per seat, then watchers by slot; null if not in voice (and for you). */
  seats: (SeatVoiceUi | null)[];
  join(): void;
  leave(): void;
  toggleMute(): void;
  toggleSilence(seat: number): void;
}

/** Watching someone's tiles (online only). */
export interface PeekUi {
  /** Watching: whose tiles you see, or asked to see. */
  mine: { seat: number; asking: boolean } | null;
  /** Watching: ask the player in `seat` (a bot's you see straight away). */
  ask?: (seat: number) => void;
  /** Watching: stop seeing their tiles. */
  stopMine?: () => void;
  /** Playing: watchers asking to see your tiles. */
  requests: { slot: number; name: string }[];
  /** Playing: watchers who see your tiles. */
  watchers: { slot: number; name: string }[];
  answer(slot: number, allow: boolean): void;
  /** Playing: stop the watcher in `slot` seeing your tiles. */
  stop(slot: number): void;
}

/**
 * Everything the game screen needs, whether the game runs here (vs bots)
 * or on the server (with friends).
 */
export interface GameController {
  view: PlayerView;
  /** Display name per seat. */
  names: string[];
  /** Per seat: true if that player has dropped off. */
  offline: boolean[];
  /** Per seat: true for bots. */
  bots: boolean[];
  timerSeconds: number;
  /** Time left on your turn when this view was made. */
  turnRemainingMs: number | null;
  /** The whole length of the current turn's clock (shorter for someone who keeps running out). */
  turnTotalMs: number | null;
  log: LogLine[];
  roomCode?: string;
  /** `slam`: the tile was banged down, this hard (0–1): the tiles around it scatter for everyone. */
  act(action: Action, slam?: number): void;
  /** The newest tile someone else slammed down (online). */
  slam?: { seat: number; id: number; power: number } | null;
  /** Send a quick reaction (one of REACTIONS). */
  react(text: string): void;
  /** The newest reaction from anyone at the table. */
  reaction: Reaction | null;
  round: {
    onNext(): void;
    /** You already pressed Next round and are waiting for others. */
    waiting: boolean;
    waitingFor: string[];
  };
  end: {
    /** Vote for a rematch; it starts when everyone has. */
    onRematch(): void;
    /** You already voted and are waiting for others. */
    waiting: boolean;
    waitingFor: string[];
    /** Host only: back to the room screen. */
    onLobby?: () => void;
    /** Host only: start the rematch without waiting. */
    onStartNow?: () => void;
  };
  onQuit(): void;
  voice?: VoiceUi;
  /** People watching instead of playing (online). Slots are for voice and reactions. */
  watchers?: { slot: number; name: string; isYou: boolean }[];
  /** You're watching: take over the bot in `seat`. */
  onTakeSeat?: (seat: number) => void;
  /** You're playing online: get up and watch; a bot plays your tiles (and anyone watching can take over). */
  onWatch?: () => void;
  /** Watching someone's tiles, or letting someone watch yours (online). */
  peek?: PeekUi;
  /** You're the host of an online room: mute or remove people. */
  host?: HostControls;
  /**
   * Between rounds: the turn the finished round is wound back to (null: as it ended). Everyone sees
   * the same step; `onStep` is there only for whoever may move it (the host, or you vs bots).
   */
  replay?: { step: number | null; onStep?: (step: number | null) => void };
}
