import { canDraw, legalMoves } from './game';
import type { Rng } from './rng';
import { isDouble, pips } from './tiles';
import type { Action, GameState } from './types';

/**
 * A simple bot: gets rid of heavy tiles and doubles first (they're the hardest to place
 * and cost the most if the round is lost). Draws or passes when it must.
 */
export function botAction(state: GameState, rng: Rng = Math.random): Action {
  const player = state.current;
  const moves = legalMoves(state, player);
  if (moves.length > 0) {
    let best = moves[0]!;
    let bestScore = -Infinity;
    for (const m of moves) {
      const score = pips(m.tile) + (isDouble(m.tile) ? 4 : 0) + rng() * 0.5;
      if (score > bestScore) {
        best = m;
        bestScore = score;
      }
    }
    return { type: 'play', player, tile: best.tile, end: best.end };
  }
  if (canDraw(state, player)) return { type: 'draw', player };
  return { type: 'pass', player };
}
