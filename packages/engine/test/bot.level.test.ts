import { describe, expect, it } from 'vitest';
import {
  applyAction,
  botAction,
  legalMoves,
  mulberry32,
  newGame,
  startNextRound,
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

  it('every level only ever makes legal moves', () => {
    for (const level of ['easy', 'normal', 'hard'] as BotLevel[]) {
      expect(() => match('block4', level, level, 3, 11)).not.toThrow();
      expect(() => match('draw2', level, level, 3, 12)).not.toThrow();
    }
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

  it('each level beats the one below it', () => {
    // Measured over 400 games: hard beats normal about 84% of the time, normal beats easy about 90%.
    const hardVsNormal = match('block4', 'hard', 'normal', 60, 22);
    expect(hardVsNormal[0]).toBeGreaterThan(hardVsNormal[1]! * 2);
    const normalVsEasy = match('block4', 'normal', 'easy', 60, 23);
    expect(normalVsEasy[0]).toBeGreaterThan(normalVsEasy[1]! * 2);
  });
});
