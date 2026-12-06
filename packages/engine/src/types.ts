/** A tile, always stored normalized: [low, high]. */
export type Tile = readonly [number, number];

/** 2 players play Draw, 4 players play Block with partners. */
export type Mode = 'draw2' | 'block4';

export type End = 'left' | 'right';

export interface ModeConfig {
  players: 2 | 4;
  handSize: number;
  targetScore: number;
  /** Draw from the boneyard when stuck (Draw mode). */
  canDraw: boolean;
  /** Partners sit across: players 0 & 2 are team 0, players 1 & 3 are team 1. */
  teams: boolean;
}

/** A tile as it sits in the line, oriented left-to-right. */
export interface PlacedTile {
  tile: Tile;
  left: number;
  right: number;
  /** Who played it. */
  player: number;
  /** 0 for the first tile of the round, 1 for the next, and so on. */
  order: number;
}

export interface Move {
  tile: Tile;
  end: End;
}

export type Action =
  | { type: 'play'; player: number; tile: Tile; end: End }
  | { type: 'draw'; player: number }
  | { type: 'pass'; player: number };

export interface RoundResult {
  reason: 'domino' | 'blocked';
  /** Player who won the round; null on a blocked tie. */
  winner: number | null;
  /** Team (side) that scored; null on a blocked tie. */
  winningTeam: number | null;
  points: number;
  /** Pips left in each player's hand at the end of the round. */
  pips: number[];
  /** Who starts the next round. */
  nextStarter: number;
  /** Player whose move blocked the game (blocked rounds only). */
  blocker: number | null;
}

export type Phase = 'playing' | 'roundOver' | 'gameOver';

/** One line of the score sheet. */
export interface RoundRecord {
  round: number;
  reason: 'domino' | 'blocked';
  /** Player who won the round; null on a blocked tie. */
  winner: number | null;
  /** Side that scored; null when nobody scored. */
  winningTeam: number | null;
  points: number;
}

export interface GameState {
  mode: Mode;
  config: ModeConfig;
  /** Score per side. Side = player in 2p, team in 4p. Always length 2. */
  scores: number[];
  /** 1-based round number. */
  round: number;
  hands: Tile[][];
  boneyard: Tile[];
  line: PlacedTile[];
  /** Whose turn it is. */
  current: number;
  /** The first tile of the round must be this one (6/6 in the first 4-player round). */
  mustOpenWith: Tile | null;
  /** Last player to put a tile on the line. */
  lastPlayed: number | null;
  phase: Phase;
  roundResult: RoundResult | null;
  /**
   * Per player, the numbers they are known not to hold this round: when someone passes or draws,
   * everyone at the table sees they have nothing for either open end.
   */
  missing: number[][];
  /** Every finished round of this game, oldest first. */
  history: RoundRecord[];
  /** Set when phase is 'gameOver'. */
  winningTeam: number | null;
  /** How this round was dealt, and every action since: enough to replay it move by move. */
  roundStart: RoundStart;
  actions: Action[];
}

/** A round as dealt, before anyone moved. */
export interface RoundStart {
  hands: Tile[][];
  boneyard: Tile[];
  current: number;
  mustOpenWith: Tile | null;
}
