import { describe, expect, it } from 'vitest';
import {
  applyAction,
  botAction,
  mulberry32,
  newGame,
  resolveTimeout,
  startNextRound,
  tileKey,
  type GameState,
  type Mode,
} from '../src';
import { setup } from './helpers';

function playWholeGame(mode: Mode, seed: number): GameState {
  const rng = mulberry32(seed);
  let s = newGame(mode, rng);
  for (let steps = 0; steps < 10_000; steps++) {
    if (s.phase === 'gameOver') return s;
    if (s.phase === 'roundOver') {
      s = startNextRound(s, rng);
      continue;
    }
    s = resolveTimeout(s, rng);
    // Every tile is somewhere exactly once.
    const all = [...s.hands.flat(), ...s.boneyard, ...s.line.map((p) => p.tile)].map(tileKey);
    expect(all).toHaveLength(28);
    expect(new Set(all).size).toBe(28);
    // The line always connects.
    for (let i = 1; i < s.line.length; i++) expect(s.line[i]!.left).toBe(s.line[i - 1]!.right);
  }
  throw new Error('game did not finish');
}

describe('full random games', () => {
  for (const mode of ['draw2', 'block4'] as const) {
    it(`${mode}: 200 games all finish with a winner at or above the target`, { timeout: 30_000 }, () => {
      for (let seed = 0; seed < 200; seed++) {
        const s = playWholeGame(mode, seed);
        expect(s.winningTeam).not.toBeNull();
        expect(s.scores[s.winningTeam!]).toBeGreaterThanOrEqual(s.config.targetScore);
      }
    });
  }
});

describe('bots', () => {
  it('plays the heaviest tile', () => {
    const s = setup({
      mode: 'block4',
      hands: [[[6, 1], [6, 5], [3, 0], [3, 3]], [[0, 0]], [[0, 0]], [[0, 0]]],
      line: [[6, 6], [6, 3]], // ends 6 … 3
    });
    expect(botAction(s, mulberry32(1))).toMatchObject({ type: 'play', tile: [5, 6] });
  });

  it('prefers a double over a plain tile of equal weight', () => {
    const s = setup({
      mode: 'block4',
      hands: [[[5, 5], [6, 4]], [[0, 0]], [[0, 0]], [[0, 0]]],
      line: [[6, 5]], // ends 6 … 5
    });
    expect(botAction(s, mulberry32(1))).toMatchObject({ type: 'play', tile: [5, 5] });
  });

  it('bots finish 200 games with only legal actions', () => {
    for (let seed = 0; seed < 200; seed++) {
      const rng = mulberry32(seed);
      let s = newGame(seed % 2 ? 'draw2' : 'block4', rng);
      for (let i = 0; i < 10_000 && s.phase !== 'gameOver'; i++) {
        s = s.phase === 'roundOver' ? startNextRound(s, rng) : applyAction(s, botAction(s, rng));
      }
      expect(s.phase).toBe('gameOver');
    }
  });
});

describe('score sheet', () => {
  it.each(['draw2', 'block4'] as Mode[])('%s: one line per round that adds up to the final score', (mode) => {
    const s = playWholeGame(mode, 7);
    expect(s.history).toHaveLength(s.round);
    expect(s.history.map((r) => r.round)).toEqual(Array.from({ length: s.round }, (_, i) => i + 1));
    for (const side of [0, 1]) {
      const total = s.history.filter((r) => r.winningTeam === side).reduce((sum, r) => sum + r.points, 0);
      expect(total).toBe(s.scores[side]);
    }
  });
});
