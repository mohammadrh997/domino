import { describe, expect, it } from 'vitest';
import {
  applyAction,
  botAction,
  botInternals,
  legalMoves,
  mulberry32,
  newGame,
  startNextRound,
  tileKey,
  type BotLevel,
  type GameState,
  type Mode,
} from '../src';
import { setup } from './helpers';

/** Play whole games with one level on side 0 and another on side 1; return games won per side. */
function match(mode: Mode, side0: BotLevel, side1: BotLevel, games: number, seed: number): number[] {
  const rng = mulberry32(seed);
  const wins = [0, 0];
  for (let g = 0; g < games; g++) {
    let s: GameState = newGame(mode, rng);
    for (let steps = 0; steps < 20_000 && s.phase !== 'gameOver'; steps++) {
      if (s.phase === 'roundOver') {
        s = startNextRound(s, rng);
        continue;
      }
      const side = mode === 'block4' ? s.current % 2 : s.current;
      s = applyAction(s, botAction(s, rng, side === 0 ? side0 : side1));
    }
    wins[s.winningTeam!]!++;
  }
  return wins;
}

describe('bot levels', () => {
  it('a pass tells everyone which numbers that player lacks', () => {
    const s = setup({ mode: 'block4', hands: [[[0, 0]], [[1, 2]], [[3, 4]], [[5, 5]]], line: [[6, 6]], current: 0 });
    const after = applyAction(s, { type: 'pass', player: 0 });
    expect(after.missing[0]).toEqual([6]);
    expect(after.missing[1]).toEqual([]);
  });

  it('every level only ever makes legal moves', { timeout: 60_000 }, () => {
    for (const level of ['easy', 'normal', 'hard'] as BotLevel[]) {
      expect(() => match('block4', level, level, 3, 11)).not.toThrow();
      expect(() => match('draw2', level, level, 3, 12)).not.toThrow();
    }
  });

  it('a draw tells everyone which numbers that player had', () => {
    const s = setup({ mode: 'draw2', hands: [[[0, 0]], [[1, 2]]], line: [[3, 6]], boneyard: [[4, 4], [5, 5]] });
    const after = applyAction(s, { type: 'draw', player: 0 });
    expect(after.missing[0]).toEqual([3, 6]);
    // A later draw on other ends replaces it: the tiles drawn since may hold those numbers.
    const later = applyAction({ ...after, line: [{ ...after.line[0]!, left: 1, right: 2, tile: [1, 2] }] }, {
      type: 'draw',
      player: 0,
    });
    expect(later.missing[0]).toEqual([1, 2]);
  });

  it('reads which numbers each player keeps playing to', () => {
    const s = setup({ mode: 'block4', hands: [[], [], [], []], line: [[2, 6], [6, 6], [6, 3], [3, 3]] });
    // Order: 6|6 first, then 6|3 (right, opens 3), then 2|6 (left, opens 2), then 3|3 (right, opens 3).
    s.line[0]!.order = 2;
    s.line[0]!.player = 1;
    s.line[1]!.order = 0;
    s.line[2]!.order = 1;
    s.line[2]!.player = 1;
    s.line[3]!.order = 3;
    s.line[3]!.player = 1;
    const lean = botInternals.readPlays(s);
    expect(lean[1]).toEqual([0, 0, 1, 2, 0, 0, 0]);
    expect(lean[0]).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('imagined deals keep to what is known', () => {
    const s = newGame('block4', mulberry32(5));
    const known = { ...s, missing: [[], [6, 5], [], [0]] };
    const unknown = botInternals.unknownTiles(known, 0);
    expect(unknown).toHaveLength(21);
    const lean = botInternals.readPlays(known);
    const rng = mulberry32(9);
    for (let i = 0; i < 50; i++) {
      const deal = botInternals.imagineDeal(known, 0, unknown, lean, rng);
      expect(deal.hands[0]).toEqual(known.hands[0]);
      for (const p of [1, 2, 3]) expect(deal.hands[p]).toHaveLength(7);
      expect(deal.hands[1]!.flat().some((v) => v === 5 || v === 6)).toBe(false);
      expect(deal.hands[3]!.flat().includes(0)).toBe(false);
      expect(new Set(deal.hands.flat().map(tileKey)).size).toBe(28);
    }
  });

  it('hard never peeks at the other hands', () => {
    const a = setup({
      mode: 'block4',
      hands: [[[2, 4], [5, 1], [0, 3]], [[0, 0], [3, 3]], [[6, 6], [4, 4]], [[6, 1], [1, 1]]],
      line: [[2, 3], [3, 5]],
    });
    // Same table, the hidden tiles dealt differently.
    const b = { ...a, hands: [a.hands[0]!, [[4, 4], [1, 1]], [[0, 0], [6, 1]], [[3, 3], [6, 6]]] as typeof a.hands };
    const moves = legalMoves(a, 0);
    expect(moves.length).toBeGreaterThan(1);
    for (let seed = 0; seed < 10; seed++) {
      // No time limit, so both think through exactly the same number of deals.
      const ma = botInternals.searchMove(a, 0, moves, mulberry32(seed), Infinity);
      const mb = botInternals.searchMove(b, 0, moves, mulberry32(seed), Infinity);
      expect(ma).toEqual(mb);
    }
  });

  it('normal opens the number its partner keeps playing to', () => {
    // Ends 5 … 1. 5|0 on the left is the heavier tile; 1|2 on the right keeps the 5 open.
    const s = setup({
      mode: 'block4',
      hands: [[[1, 2], [5, 0]], [[2, 2]], [[4, 4]], [[6, 6]]],
      line: [[5, 3], [3, 1]],
    });
    const playedBy = (p: number) => ({ ...s, line: [{ ...s.line[0]!, order: 1, player: p }, { ...s.line[1]!, order: 0 }] });
    // An opponent opened the 5: get rid of the heavy tile.
    expect(botAction(playedBy(1), mulberry32(1), 'normal')).toMatchObject({ tile: [0, 5], end: 'left' });
    // The partner opened the 5: leave it for them.
    expect(botAction(playedBy(2), mulberry32(1), 'normal')).toMatchObject({ tile: [1, 2], end: 'right' });
  });

  it('hard prefers a move that leaves the next player stuck', () => {
    // Ends 2 … 5. Next player (1) is known to have no 4 and no 5.
    const s = setup({
      mode: 'block4',
      hands: [[[2, 4], [5, 1]], [[0, 0], [3, 3]], [[6, 6]], [[6, 1]]],
      line: [[2, 3], [3, 5]],
      current: 0,
    });
    const known = { ...s, missing: [[], [4, 5], [], []] };
    const a = botAction(known, () => 0, 'hard');
    // Playing 2|4 on the left makes the ends 4 … 5: both numbers player 1 lacks.
    expect(a).toMatchObject({ type: 'play', tile: [2, 4], end: 'left' });
    expect(legalMoves(known, 0).length).toBeGreaterThan(1);
  });

  it('each level beats the one below it', { timeout: 60_000 }, () => {
    // Measured over hundreds of games: hard beats normal about 97% of the time, normal beats easy about 92%.
    const hardVsNormal = match('block4', 'hard', 'normal', 16, 22);
    expect(hardVsNormal[0]).toBeGreaterThan(hardVsNormal[1]! * 2);
    const normalVsEasy = match('block4', 'normal', 'easy', 60, 23);
    expect(normalVsEasy[0]).toBeGreaterThan(normalVsEasy[1]! * 2);
  });
});
