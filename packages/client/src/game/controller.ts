import type { Action, LogLine, PlayerView, Reaction } from '@domino/engine';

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
  log: LogLine[];
  roomCode?: string;
  act(action: Action): void;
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
    /** Present when you may restart (local, or the host online). */
    onAgain?: () => void;
    onLobby?: () => void;
    waitingForHost?: string;
  };
  onQuit(): void;
}
