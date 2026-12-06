import { describe, expect, it } from 'vitest';
import {
  applyAction,
  botAction,
  mulberry32,
  newGame,
  playerView,
  replayCuts,
  replayFrame,
  replayLength,
  spectatorView,
  type GameState,
  type Mode,
} from '../src';

function finishRound(mode: Mode, seed: number): GameState {
  const rng = mulberry32(seed);
  let s = newGame(mode, rng);
  while (s.phase === 'playing') s = applyAction(s, botAction(s, rng, 'easy'));
  return s;
}

describe('replaying a finished round', () => {
  it('is only sent once the round is over', () => {
    const s = newGame('block4', mulberry32(1));
    expect(playerView(s, 0).replay).toBeNull();
    expect(playerView(finishRound('block4', 1), 0).replay).not.toBeNull();
  });

  for (const mode of ['block4', 'draw2'] as const) {
    it(`${mode}: the last step is the table as it ended, the first is the deal`, () => {
      for (let seed = 0; seed < 30; seed++) {
        const s = finishRound(mode, seed);
        const view = playerView(s, 1);
        const replay = view.replay!;
        const steps = replayLength(replay.actions);

        const end = replayFrame(view, replay, steps).view;
        expect(end.line).toEqual(view.line);
        expect(end.revealedHands).toEqual(view.revealedHands);
        expect(end.hand).toEqual(view.hand);

        const deal = replayFrame(view, replay, 0);
        expect(deal.view.line).toEqual([]);
        expect(deal.view.revealedHands).toEqual(replay.start.hands);
        expect(deal.action).toBeNull();

        // Each step is one turn: a tile played, or a pass (draws ride along with the play after them).
        for (let k = 1; k <= steps; k++) {
          const before = replayFrame(view, replay, k - 1).view;
          const { view: after, action } = replayFrame(view, replay, k);
          if (action!.type === 'play') expect(after.line.length).toBe(before.line.length + 1);
          else expect(after.line.length).toBe(before.line.length);
        }
      }
    });
  }

  it('draws are folded into the turn that follows them', () => {
    const p = (type: 'play' | 'draw' | 'pass') =>
      type === 'play' ? { type, player: 0, tile: [0, 0] as const, end: 'right' as const } : { type, player: 0 };
    expect(replayCuts([p('play'), p('draw'), p('draw'), p('play'), p('pass')])).toEqual([0, 1, 4, 5]);
    // A draw that ends the round is a step of its own.
    expect(replayCuts([p('play'), p('draw')])).toEqual([0, 1, 2]);
  });

  it('a watcher sees seat 0 as their hand', () => {
    const s = finishRound('block4', 4);
    const view = spectatorView(s);
    const frame = replayFrame(view, view.replay!, 0).view;
    expect(frame.hand).toEqual(view.replay!.start.hands[0]);
  });
});
