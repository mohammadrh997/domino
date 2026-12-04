import { applyAction, canDraw, legalMoves, openEnds, teamOf } from './game';
import type { Rng } from './rng';
import { hasPip, isDouble, pips } from './tiles';
import type { Action, GameState, Move } from './types';

/**
 * How well the bots play.
 * - easy: any tile that fits.
 * - normal: gets rid of heavy tiles and doubles first.
 * - hard: also keeps its own options open, plays on numbers the next opponent is known to lack,
 *   avoids starving its partner, and only blocks the game when its side would win.
 */
export type BotLevel = 'easy' | 'normal' | 'hard';

export const BOT_LEVELS: BotLevel[] = ['easy', 'normal', 'hard'];

export function botAction(state: GameState, rng: Rng = Math.random, level: BotLevel = 'normal'): Action {
  const player = state.current;
  const moves = legalMoves(state, player);
  if (moves.length > 0) {
    let best = moves[0]!;
    if (level === 'easy') {
      best = moves[Math.floor(rng() * moves.length)]!;
    } else {
      let bestScore = -Infinity;
      for (const m of moves) {
        const score = (level === 'hard' ? hardScore(state, player, m) : heavyScore(m)) + rng() * 0.5;
        if (score > bestScore) {
          best = m;
          bestScore = score;
        }
      }
    }
    return { type: 'play', player, tile: best.tile, end: best.end };
  }
  if (canDraw(state, player)) return { type: 'draw', player };
  return { type: 'pass', player };
}

/** Heavy tiles and doubles first: they cost the most if the round is lost. */
function heavyScore(m: Move): number {
  return pips(m.tile) + (isDouble(m.tile) ? 4 : 0);
}

/** Looks one move ahead, using only what a player at the table could know. */
function hardScore(state: GameState, player: number, m: Move): number {
  const after = applyAction(state, { type: 'play', player, tile: m.tile, end: m.end });

  // Going out, or a block: the round ends right here.
  if (after.phase !== 'playing') {
    const r = after.roundResult!;
    if (r.winningTeam === null) return -20;
    return r.winningTeam === teamOf(state, player) ? 1000 + r.points : -1000;
  }

  let score = heavyScore(m);
  const ends = openEnds(after.line)!;
  const endValues = ends.left === ends.right ? [ends.left] : [ends.left, ends.right];

  // Keep options: tiles left in my hand that will fit next time.
  const mine = after.hands[player]!;
  score += 2 * mine.filter((t) => endValues.some((v) => hasPip(t, v))).length;
  // Variety: holding many different numbers makes it harder to get stuck.
  score += 0.5 * new Set(mine.flat()).size;

  const players = state.config.players;
  const next = (player + 1) % players;
  const partner = players === 4 ? (player + 2) % players : null;
  for (const v of endValues) {
    // Nobody else can hold v if all seven v tiles are in my hand or on the table.
    const seen =
      after.line.filter((p) => hasPip(p.tile, v)).length + mine.filter((t) => hasPip(t, v)).length;
    const nobodyHas = seen >= 7;
    if (nobodyHas || after.missing[next]!.includes(v)) score += 4;
    if (partner !== null && (nobodyHas || after.missing[partner]!.includes(v))) score -= 3;
  }
  return score;
}
