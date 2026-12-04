import { canDraw, canPass, legalMoves, teamOf } from './game';
import type { GameState, Mode, Move, Phase, PlacedTile, RoundRecord, RoundResult, Tile } from './types';

/** What one player is allowed to see. The server sends this, never the full state. */
export interface PlayerView {
  mode: Mode;
  you: number;
  yourTeam: number;
  hand: Tile[];
  /** Tile count per player. */
  handCounts: number[];
  boneyardCount: number;
  line: PlacedTile[];
  current: number;
  scores: number[];
  targetScore: number;
  round: number;
  phase: Phase;
  mustOpenWith: Tile | null;
  legalMoves: Move[];
  canDraw: boolean;
  canPass: boolean;
  roundResult: RoundResult | null;
  /** Everyone's hand, only once the round is over. */
  revealedHands: Tile[][] | null;
  /** Score sheet: every finished round. */
  history: RoundRecord[];
  winningTeam: number | null;
}

export function playerView(state: GameState, player: number): PlayerView {
  const over = state.phase !== 'playing';
  return {
    mode: state.mode,
    you: player,
    yourTeam: teamOf(state, player),
    hand: state.hands[player]!.slice(),
    handCounts: state.hands.map((h) => h.length),
    boneyardCount: state.boneyard.length,
    line: state.line.slice(),
    current: state.current,
    scores: state.scores.slice(),
    targetScore: state.config.targetScore,
    round: state.round,
    phase: state.phase,
    mustOpenWith: state.mustOpenWith,
    legalMoves: legalMoves(state, player),
    canDraw: canDraw(state, player),
    canPass: canPass(state, player),
    roundResult: state.roundResult,
    revealedHands: over ? state.hands.map((h) => h.slice()) : null,
    history: state.history.slice(),
    winningTeam: state.winningTeam,
  };
}
