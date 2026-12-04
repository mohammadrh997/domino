import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createDeck,
  legalMoves,
  mulberry32,
  newGame,
  sameTile,
  startNextRound,
  tileKey,
  type GameState,
} from '../src';

describe('deck', () => {
  it('has 28 unique tiles from 0/0 to 6/6', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(28);
    expect(new Set(deck.map(tileKey)).size).toBe(28);
  });
});

describe('dealing', () => {
  it('2 players: 8 tiles each, 12 in the boneyard, target 100', () => {
    const s = newGame('draw2', mulberry32(7));
    expect(s.hands.map((h) => h.length)).toEqual([8, 8]);
    expect(s.boneyard).toHaveLength(12);
    expect(s.config.targetScore).toBe(100);
  });

  it('4 players: 7 tiles each, empty boneyard, target 150', () => {
    const s = newGame('block4', mulberry32(7));
    expect(s.hands.map((h) => h.length)).toEqual([7, 7, 7, 7]);
    expect(s.boneyard).toHaveLength(0);
    expect(s.config.targetScore).toBe(150);
  });

  it('deals every tile exactly once', () => {
    const s = newGame('draw2', mulberry32(3));
    const all = [...s.hands.flat(), ...s.boneyard].map(tileKey);
    expect(new Set(all).size).toBe(28);
  });
});

describe('first round starter', () => {
  it('4 players: the 6/6 holder starts and may only play 6/6', () => {
    for (let seed = 0; seed < 20; seed++) {
      const s = newGame('block4', mulberry32(seed));
      const holder = s.hands.findIndex((h) => h.some((t) => sameTile(t, [6, 6])));
      expect(s.current).toBe(holder);
      const moves = legalMoves(s, holder);
      expect(moves).toHaveLength(1);
      expect(sameTile(moves[0]!.tile, [6, 6])).toBe(true);
    }
  });

  it('4 players: opening with anything other than 6/6 is refused', () => {
    const s = newGame('block4', mulberry32(5));
    const other = s.hands[s.current]!.find((t) => !sameTile(t, [6, 6]))!;
    expect(() =>
      applyAction(s, { type: 'play', player: s.current, tile: other, end: 'right' }),
    ).toThrow(/6\/6/);
  });

  it('2 players: random starter (both seats happen), any tile allowed', () => {
    const starters = new Set<number>();
    for (let seed = 0; seed < 30; seed++) {
      const s = newGame('draw2', mulberry32(seed));
      starters.add(s.current);
      expect(legalMoves(s, s.current)).toHaveLength(8);
    }
    expect(starters).toEqual(new Set([0, 1]));
  });
});

describe('later rounds', () => {
  it('the previous round winner starts, with any tile', () => {
    const s = newGame('block4', mulberry32(9));
    const over: GameState = {
      ...s,
      phase: 'roundOver',
      roundResult: {
        reason: 'domino',
        winner: 3,
        winningTeam: 1,
        points: 20,
        pips: [5, 0, 10, 5],
        nextStarter: 3,
        blocker: null,
      },
    };
    const next = startNextRound(over, mulberry32(10));
    expect(next.round).toBe(2);
    expect(next.current).toBe(3);
    expect(next.mustOpenWith).toBeNull();
    expect(next.line).toHaveLength(0);
    expect(legalMoves(next, 3)).toHaveLength(7);
  });

  it('cannot start a new round while one is in play', () => {
    expect(() => startNextRound(newGame('draw2', mulberry32(1)))).toThrow();
  });
});
