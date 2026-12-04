import { describe, expect, it } from 'vitest';
import { applyAction, legalMoves, newGame } from './game';
import { mulberry32 } from './rng';
import { playerView, predictPlay } from './view';

describe('predictPlay', () => {
  it('matches what the server shows after the same move', () => {
    const rng = mulberry32(7);
    let state = newGame('block4', rng);
    for (let turn = 0; turn < 12 && state.phase === 'playing'; turn++) {
      const p = state.current;
      const moves = legalMoves(state, p);
      if (moves.length === 0) {
        state = applyAction(state, { type: 'pass', player: p });
        continue;
      }
      const m = moves[moves.length - 1]!;
      const predicted = predictPlay(playerView(state, p), m.tile, m.end)!;
      state = applyAction(state, { type: 'play', player: p, tile: m.tile, end: m.end });
      if (state.phase !== 'playing') break;
      const actual = playerView(state, p);
      expect(predicted.line).toEqual(actual.line);
      expect(predicted.hand).toEqual(actual.hand);
      expect(predicted.handCounts).toEqual(actual.handCounts);
      expect(predicted.current).toBe(actual.current);
    }
  });

  it('refuses a tile that does not fit or is not yours to play', () => {
    const state = newGame('block4', mulberry32(3));
    const other = (state.current + 1) % 4;
    expect(predictPlay(playerView(state, other), state.hands[other]![0]!, 'right')).toBeNull();
  });
});
