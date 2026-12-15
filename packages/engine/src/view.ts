import { canDraw, canPass, legalMoves, teamOf } from './game';
import { otherPip, sameTile } from './tiles';
import type { RoundReplay } from './replay';
import type { GameState, Mode, Move, Phase, PlacedTile, RoundRecord, RoundResult, Tile } from './types';

/** What one player is allowed to see. The server sends this, never the full state. */
export interface PlayerView {
  mode: Mode;
  /** Watching, not playing: no hand, no moves, seen from seat 0's side of the table. */
  spectating: boolean;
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
  /** The round as dealt and played, only once it's over: to step back through it. */
  replay: RoundReplay | null;
  /** Score sheet: every finished round. */
  history: RoundRecord[];
  winningTeam: number | null;
}

export function playerView(state: GameState, player: number): PlayerView {
  const over = state.phase !== 'playing';
  return {
    mode: state.mode,
    spectating: false,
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
    replay: over ? { start: state.roundStart, actions: state.actions.slice() } : null,
    history: state.history.slice(),
    winningTeam: state.winningTeam,
  };
}

/**
 * What someone watching sees: only what's on the table (the line, tile counts, scores),
 * from seat 0's side. Hands show once the round is over, as they do for players.
 */
export function spectatorView(state: GameState): PlayerView {
  const v = playerView(state, 0);
  return {
    ...v,
    spectating: true,
    hand: v.revealedHands ? v.revealedHands[0]!.slice() : [],
    legalMoves: [],
    canDraw: false,
    canPass: false,
  };
}

/**
 * A watcher the player in `seat` let see their tiles: the table from that seat's side, with that
 * player's hand face up, and nothing to play. Nobody else's tiles (until the round is over).
 */
export function peekView(state: GameState, seat: number): PlayerView {
  const v = playerView(state, seat);
  return { ...v, spectating: true, legalMoves: [], canDraw: false, canPass: false };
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
