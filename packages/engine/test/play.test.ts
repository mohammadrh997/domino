import { describe, expect, it } from 'vitest';
import { applyAction, canDraw, canPass, legalMoves, openEnds, playerView } from '../src';
import { setup } from './helpers';

describe('matching ends', () => {
  const s = setup({
    mode: 'block4',
    hands: [[[3, 4], [1, 2], [2, 6]], [[0, 0]], [[0, 1]], [[0, 2]]],
    line: [[3, 6], [6, 6], [6, 2]], // ends: 3 ... 2
  });

  it('lists only tiles that fit an open end', () => {
    const moves = legalMoves(s, 0).map((m) => `${m.tile[0]}${m.tile[1]}:${m.end}`);
    expect(moves.sort()).toEqual(['12:right', '26:right', '34:left'].sort());
  });

  it('playing on the left updates the left end', () => {
    const n = applyAction(s, { type: 'play', player: 0, tile: [3, 4], end: 'left' });
    expect(openEnds(n.line)).toEqual({ left: 4, right: 2 });
    expect(n.line[0]).toMatchObject({ left: 4, right: 3 });
    expect(n.hands[0]).toHaveLength(2);
    expect(n.current).toBe(1);
  });

  it('playing on the right updates the right end, tile given in any orientation', () => {
    const n = applyAction(s, { type: 'play', player: 0, tile: [2, 1], end: 'right' });
    expect(openEnds(n.line)).toEqual({ left: 3, right: 1 });
  });

  it('refuses a tile that does not match the chosen end', () => {
    expect(() => applyAction(s, { type: 'play', player: 0, tile: [1, 2], end: 'left' })).toThrow();
  });

  it('refuses a tile you do not hold', () => {
    expect(() => applyAction(s, { type: 'play', player: 0, tile: [2, 2], end: 'right' })).toThrow();
  });

  it('refuses to act out of turn', () => {
    expect(() => applyAction(s, { type: 'pass', player: 1 })).toThrow(/turn/);
  });

  it('refuses to pass when you can play', () => {
    expect(() => applyAction(s, { type: 'pass', player: 0 })).toThrow();
    expect(canPass(s, 0)).toBe(false);
  });

  it('a tile fitting both ends with the same pip is listed once', () => {
    const t = setup({ mode: 'block4', hands: [[[5, 1]], [[0, 0]], [[0, 0]], [[0, 0]]], line: [[5, 5]] });
    expect(legalMoves(t, 0)).toHaveLength(1);
  });
});

describe('Block mode (4 players)', () => {
  it('stuck player passes; no drawing', () => {
    const s = setup({
      mode: 'block4',
      hands: [[[0, 0], [0, 1]], [[6, 2]], [[1, 1]], [[1, 2]]],
      line: [[6, 6]],
    });
    expect(canDraw(s, 0)).toBe(false);
    expect(canPass(s, 0)).toBe(true);
    expect(() => applyAction(s, { type: 'draw', player: 0 })).toThrow();
    const n = applyAction(s, { type: 'pass', player: 0 });
    expect(n.current).toBe(1);
  });

  it('turn goes 0 → 1 → 2 → 3 → 0', () => {
    let s = setup({
      mode: 'block4',
      // Player 0's spare 2/0 keeps the game from blocking after player 3.
      hands: [[[6, 5], [2, 0]], [[5, 4], [0, 0]], [[4, 3], [0, 0]], [[3, 2], [0, 0]]],
      line: [[6, 6]],
    });
    s = applyAction(s, { type: 'play', player: 0, tile: [6, 5], end: 'right' });
    s = applyAction(s, { type: 'play', player: 1, tile: [5, 4], end: 'right' });
    s = applyAction(s, { type: 'play', player: 2, tile: [4, 3], end: 'right' });
    expect(s.current).toBe(3);
    s = applyAction(s, { type: 'play', player: 3, tile: [3, 2], end: 'right' });
    expect(s.current).toBe(0);
  });
});

describe('Draw mode (2 players)', () => {
  const stuck = setup({
    mode: 'draw2',
    hands: [[[0, 0]], [[1, 1], [2, 2]]],
    line: [[6, 6]],
    boneyard: [[1, 3], [0, 2], [6, 4], [5, 5]],
  });

  it('stuck player must draw, not pass', () => {
    expect(canDraw(stuck, 0)).toBe(true);
    expect(canPass(stuck, 0)).toBe(false);
    expect(() => applyAction(stuck, { type: 'pass', player: 0 })).toThrow(/draw/);
  });

  it('drawing keeps the turn until a playable tile arrives', () => {
    let s = applyAction(stuck, { type: 'draw', player: 0 });
    expect(s.current).toBe(0);
    expect(s.hands[0]).toHaveLength(2);
    s = applyAction(s, { type: 'draw', player: 0 });
    expect(s.current).toBe(0);
    s = applyAction(s, { type: 'draw', player: 0 }); // 6/4 fits
    expect(s.boneyard).toHaveLength(1);
    expect(canDraw(s, 0)).toBe(false);
    expect(() => applyAction(s, { type: 'draw', player: 0 })).toThrow(/playable/);
  });

  it('with an empty boneyard, a stuck player passes', () => {
    const s = setup({
      mode: 'draw2',
      hands: [[[0, 0]], [[6, 1], [2, 2]]],
      line: [[6, 6]],
      boneyard: [],
    });
    expect(canPass(s, 0)).toBe(true);
    expect(applyAction(s, { type: 'pass', player: 0 }).current).toBe(1);
  });
});

describe('player view', () => {
  it('shows your hand but only counts for others, and the boneyard size', () => {
    const s = setup({
      mode: 'draw2',
      hands: [[[6, 1], [0, 0]], [[2, 2], [3, 3], [4, 4]]],
      line: [[6, 6]],
      boneyard: [[1, 1], [5, 5]],
    });
    const v = playerView(s, 0);
    expect(v.hand).toHaveLength(2);
    expect(v.handCounts).toEqual([2, 3]);
    expect(v.boneyardCount).toBe(2);
    expect(v.revealedHands).toBeNull();
    expect(JSON.stringify(v)).not.toContain('"boneyard"');
  });
});
