import { canDraw, legalMoves, openEnds, teamOf } from './game';
import { mulberry32, type Rng } from './rng';
import { createDeck, isDouble, pips, tileKey } from './tiles';
import type { Action, GameState, Move, Tile } from './types';

/**
 * How well the bots play.
 * - easy: any tile that fits.
 * - normal: gets rid of heavy tiles and doubles first, opens the numbers its partner keeps playing
 *   to, and doesn't leave its partner stuck.
 * - hard: reads the table like a good player (who is out of which numbers, which numbers each
 *   player keeps playing to), imagines the hands the others could hold, and plays each choice out
 *   to the end of the round many times to see which one does best for its side.
 */
export type BotLevel = 'easy' | 'normal' | 'hard';

export const BOT_LEVELS: BotLevel[] = ['easy', 'normal', 'hard'];

export function botAction(state: GameState, rng: Rng = Math.random, level: BotLevel = 'normal'): Action {
  const player = state.current;
  const moves = legalMoves(state, player);
  if (moves.length > 0) {
    let best = moves[0]!;
    if (moves.length === 1) {
      // Nothing to think about.
    } else if (level === 'easy') {
      best = moves[Math.floor(rng() * moves.length)]!;
    } else if (level === 'hard') {
      best = searchMove(state, player, moves, rng);
    } else {
      let bestScore = -Infinity;
      for (const m of moves) {
        const score = normalScore(state, player, m) + rng() * 0.5;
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

/** The open ends after playing `m`. */
function endsAfter(state: GameState, m: Move): [number, number] {
  const ends = openEnds(state.line);
  if (!ends) return [m.tile[0], m.tile[1]];
  const at = m.end === 'left' ? ends.left : ends.right;
  const out = m.tile[0] === at ? m.tile[1] : m.tile[0];
  return m.end === 'left' ? [out, ends.right] : [ends.left, out];
}

/** Heavy tiles first, and play for the partner: open their numbers, don't leave them stuck. */
function normalScore(state: GameState, player: number, m: Move): number {
  let score = heavyScore(m);
  if (state.config.teams) {
    const partner = (player + 2) % state.config.players;
    const [l, r] = endsAfter(state, m);
    // Don't leave the partner nothing to play.
    const lacks = state.missing[partner] ?? [];
    if (lacks.includes(l) && lacks.includes(r)) score -= 3;
    // Open the numbers the partner keeps playing to: they probably hold more of them.
    const lean = readPlays(state)[partner]!;
    score += 3 * (Math.min(lean[l]!, 2) + (l === r ? 0 : Math.min(lean[r]!, 2)));
  }
  return score;
}

// ---------------------------------------------------------------------------
// Hard: imagine the hidden hands, play each choice out
// ---------------------------------------------------------------------------

/** How many imagined deals each choice is played out in. More is stronger and slower. */
const WORLDS = 200;
/** But stop thinking after this long (a slow phone), as long as it has tried this many deals. */
const THINK_MS = 25;
const MIN_WORLDS = 40;
/** How much more likely a tile is in someone's hand for each time they played to one of its numbers. */
const LEAN = 0.6;

/**
 * Play each legal move out to the end of the round in many imagined deals and keep the one
 * that does best for this player's side on average. Only uses what a player at the table can
 * know: their own hand, the line, how many tiles everyone holds, and who couldn't play what.
 */
function searchMove(state: GameState, player: number, moves: Move[], rng: Rng, thinkMs = THINK_MS): Move {
  const unknown = unknownTiles(state, player);
  const lean = readPlays(state);
  const totals = moves.map(() => 0);
  const start = Date.now();
  let worlds = 0;
  while (worlds < WORLDS && (worlds < MIN_WORLDS || Date.now() - start < thinkMs)) {
    worlds++;
    const world = imagineDeal(state, player, unknown, lean, rng);
    // The same dice for every move in this deal, so the moves are compared fairly.
    const seed = Math.floor(rng() * 2 ** 32);
    for (let i = 0; i < moves.length; i++) {
      totals[i]! += playOut(state, player, moves[i]!, world, mulberry32(seed));
    }
  }
  let best = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < moves.length; i++) {
    // A pinch of the old rule of thumb settles near-ties: heavy tiles first.
    const score = totals[i]! / worlds + heavyScore(moves[i]!) * 0.05 + rng() * 0.01;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return moves[best]!;
}

/** Tiles this player can't see: not in their hand and not on the line. */
function unknownTiles(state: GameState, player: number): Tile[] {
  const seen = new Set([...state.hands[player]!, ...state.line.map((p) => p.tile)].map(tileKey));
  return createDeck().filter((t) => !seen.has(tileKey(t)));
}

/**
 * Per player, per number: how many times they played a tile that left that number open.
 * Players tend to play towards numbers they hold more of, to keep their own options open.
 */
function readPlays(state: GameState): number[][] {
  const lean = state.hands.map(() => [0, 0, 0, 0, 0, 0, 0]);
  const start = state.line.findIndex((p) => p.order === 0);
  for (let i = 0; i < state.line.length; i++) {
    const placed = state.line[i]!;
    if (placed.order === 0) continue;
    // Tiles left of the first one were played on the left end, so they opened their left number.
    const opened = i < start ? placed.left : placed.right;
    lean[placed.player]![opened]!++;
  }
  return lean;
}

interface Deal {
  hands: Tile[][];
  boneyard: Tile[];
}

/**
 * Deal the unseen tiles out at random, as they could really be: everyone gets as many as they
 * hold, nobody gets a number they're known to lack, and numbers a player keeps playing to are
 * a little more likely to end up with them.
 */
function imagineDeal(state: GameState, player: number, unknown: Tile[], lean: number[][], rng: Rng): Deal {
  const others = state.hands.map((_, p) => p).filter((p) => p !== player);
  // The most limited players first, while there's still the most to choose from.
  others.sort((a, b) => (state.missing[b]?.length ?? 0) - (state.missing[a]?.length ?? 0));

  for (let attempt = 0; attempt < 30; attempt++) {
    // After many failed tries the known gaps may not fit together: drop them rather than stall.
    const strict = attempt < 25;
    let pool = unknown.slice();
    const hands: Tile[][] = state.hands.map((h, p) => (p === player ? h.slice() : []));
    let ok = true;
    for (const p of others) {
      const lacks = strict ? (state.missing[p] ?? []) : [];
      const weight = lean[p]!.map((n) => (1 + LEAN) ** n);
      const allowed = pool.filter((t) => !lacks.includes(t[0]) && !lacks.includes(t[1]));
      const need = state.hands[p]!.length;
      if (allowed.length < need) {
        ok = false;
        break;
      }
      const weights = allowed.map((t) => weight[t[0]]! * (t[0] === t[1] ? 1 : weight[t[1]]!));
      for (let k = 0; k < need; k++) {
        let total = 0;
        for (const w of weights) total += w;
        let x = rng() * total;
        let i = 0;
        while (i < weights.length - 1 && x >= weights[i]!) x -= weights[i++]!;
        hands[p]!.push(allowed[i]!);
        allowed.splice(i, 1);
        weights.splice(i, 1);
      }
      const taken = new Set(hands[p]!.map(tileKey));
      pool = pool.filter((t) => !taken.has(tileKey(t)));
    }
    if (!ok) continue;
    // Whatever is left is the boneyard, in a random order.
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    return { hands, boneyard: pool.slice(0, state.boneyard.length) };
  }
  // Can't happen with a real deal; keep the hands as they are rather than fail.
  return { hands: state.hands.map((h) => h.slice()), boneyard: state.boneyard.slice() };
}

/**
 * Play `move`, then the rest of the round in the imagined deal, everyone playing a quick sensible
 * game. Returns the points the round is worth to this player's side (negative when it loses).
 */
function playOut(state: GameState, player: number, move: Move, deal: Deal, rng: Rng): number {
  const players = state.config.players;
  const side = (p: number) => teamOf(state, p);
  const hands = deal.hands.map((h) => h.slice());
  const boneyard = deal.boneyard.slice();
  let [left, right] = endsAfter(state, move);
  const mine = hands[player]!;
  mine.splice(
    mine.findIndex((t) => t[0] === move.tile[0] && t[1] === move.tile[1]),
    1,
  );

  let winner = -1;
  if (mine.length === 0) winner = player;
  let current = (player + 1) % players;
  let passes = 0;

  while (winner < 0) {
    const hand = hands[current]!;
    let pick = -1;
    let pickEnd: 'left' | 'right' = 'left';
    let pickScore = -Infinity;
    for (let i = 0; i < hand.length; i++) {
      const t = hand[i]!;
      for (const end of left === right ? (['left'] as const) : (['left', 'right'] as const)) {
        const at = end === 'left' ? left : right;
        if (t[0] !== at && t[1] !== at) continue;
        const out = t[0] === at ? t[1] : t[0];
        const [l, r] = end === 'left' ? [out, right] : [left, out];
        // Quick sense: heavy tiles and doubles first, keep tiles that will fit next time.
        let score = t[0] + t[1] + (t[0] === t[1] ? 4 : 0) + rng() * 2;
        for (let j = 0; j < hand.length; j++) {
          if (j === i) continue;
          const u = hand[j]!;
          if (u[0] === l || u[1] === l || u[0] === r || u[1] === r) score += 2;
        }
        if (score > pickScore) {
          pick = i;
          pickEnd = end;
          pickScore = score;
        }
      }
    }

    if (pick < 0) {
      if (state.config.canDraw && boneyard.length > 0) {
        hand.push(boneyard.pop()!);
        continue;
      }
      // Everyone stuck in a row: the game is blocked.
      if (++passes >= players) break;
      current = (current + 1) % players;
      continue;
    }

    const t = hand[pick]!;
    hand.splice(pick, 1);
    const at = pickEnd === 'left' ? left : right;
    const out = t[0] === at ? t[1] : t[0];
    if (pickEnd === 'left') left = out;
    else right = out;
    passes = 0;
    if (hand.length === 0) winner = current;
    current = (current + 1) % players;
  }

  const handPips = hands.map((h) => h.reduce((s, t) => s + t[0] + t[1], 0));
  let winningSide: number;
  if (winner >= 0) {
    winningSide = side(winner);
  } else {
    // Blocked: lowest single hand wins; a tie between the two sides scores nothing.
    const low = Math.min(...handPips);
    const sides = new Set(handPips.flatMap((v, p) => (v === low ? [side(p)] : [])));
    if (sides.size > 1) return 0;
    winningSide = [...sides][0]!;
  }
  let points = 0;
  for (let p = 0; p < players; p++) if (side(p) !== winningSide) points += handPips[p]!;
  return winningSide === side(player) ? points : -points;
}

/** For tests. */
export const botInternals = { readPlays, imagineDeal, unknownTiles, searchMove };
