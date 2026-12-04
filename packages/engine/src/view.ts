import { canDraw, canPass, legalMoves, teamOf } from './game';
import { otherPip, sameTile } from './tiles';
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

/**
 * How `view` will look once `player` plays `tile` on `end`, so the tile can move the moment it's tapped
 * while the server confirms. Round endings are left to the server. Returns null if the move doesn't fit.
 */
export function predictPlay(view: PlayerView, tile: Tile, end: 'left' | 'right'): PlayerView | null {
  const index = view.hand.findIndex((h) => sameTile(h, tile));
  if (view.phase !== 'playing' || view.current !== view.you || index === -1) return null;
  if (!view.legalMoves.some((m) => sameTile(m.tile, tile) && (m.end === end || view.line.length === 0))) return null;

  const order = view.line.length;
  let line: PlacedTile[];
  if (order === 0) {
    line = [{ tile, left: tile[0], right: tile[1], player: view.you, order }];
  } else if (end === 'left') {
    const pip = view.line[0]!.left;
    line = [{ tile, left: otherPip(tile, pip), right: pip, player: view.you, order }, ...view.line];
  } else {
    const pip = view.line[order - 1]!.right;
    line = [...view.line, { tile, left: pip, right: otherPip(tile, pip), player: view.you, order }];
  }

  return {
    ...view,
    hand: view.hand.filter((_, i) => i !== index),
    handCounts: view.handCounts.map((n, p) => (p === view.you ? n - 1 : n)),
    line,
    current: (view.you + 1) % view.handCounts.length,
    mustOpenWith: null,
    legalMoves: [],
    canDraw: false,
    canPass: false,
  };
}
