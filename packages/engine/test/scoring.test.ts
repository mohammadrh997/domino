import { describe, expect, it } from 'vitest';
import { applyAction, playerView, resolveTimeout, startNextRound, mulberry32, legalMoves, canPass, IllegalActionError, type Action } from '../src';
import { setup } from './helpers';

describe('going out (domino)', () => {
  it('2 players: winner scores the opponent pips, no rounding', () => {
    const s = setup({
      mode: 'draw2',
      hands: [[[6, 1]], [[2, 1], [4, 0]]], // opponent: 3 + 4 = 7
      line: [[6, 6]],
      boneyard: [[5, 5]],
    });
    const n = applyAction(s, { type: 'play', player: 0, tile: [6, 1], end: 'right' });
    expect(n.phase).toBe('roundOver');
    expect(n.roundResult).toMatchObject({ reason: 'domino', winner: 0, winningTeam: 0, points: 7, nextStarter: 0 });
    expect(n.scores).toEqual([7, 0]);
  });

  it('4 players: team scores both opponents, not the partner', () => {
    const s = setup({
      mode: 'block4',
      hands: [[[6, 1]], [[5, 5]], [[6, 4]], [[3, 0], [2, 2]]], // opps: 10 + 7 = 17, partner 10 ignored
      line: [[6, 6]],
    });
    const n = applyAction(s, { type: 'play', player: 0, tile: [6, 1], end: 'right' });
    expect(n.roundResult).toMatchObject({ winner: 0, winningTeam: 0, points: 17, nextStarter: 0 });
    expect(n.scores).toEqual([17, 0]);
    expect(playerView(n, 1).revealedHands).not.toBeNull();
  });
});

describe('blocked game', () => {
  // Scenarios use the line 5 … 4; playing 4/5 on the right closes both ends at 5,
  // and no hand holds another 5, so nobody can move.

  it('example from RULES.md: me 6, partner 20, opponents 10 and 12 → I win, start next, we score 22', () => {
    // Player 0 plays 4/5 on the right, closing both ends at 5. No other 5s remain in hands.
    const s = setup({
      mode: 'block4',
      hands: [
        [[4, 5], [6, 0]], // after playing: 6
        [[6, 4]], // 10
        [[6, 6], [4, 4]], // 20 (partner)
        [[6, 2], [4, 0]], // 12
      ],
      line: [[5, 1], [1, 4]], // ends 5 ... 4
      current: 0,
    });
    const n = applyAction(s, { type: 'play', player: 0, tile: [4, 5], end: 'right' });
    expect(n.phase).toBe('roundOver');
    expect(n.roundResult).toMatchObject({
      reason: 'blocked',
      winner: 0,
      winningTeam: 0,
      points: 22,
      nextStarter: 0,
      blocker: 0,
      pips: [6, 10, 20, 12],
    });
    expect(n.scores).toEqual([22, 0]);
  });

  it('lowest hand on the other team wins even if someone else blocked', () => {
    const s = setup({
      mode: 'block4',
      hands: [[[4, 5], [6, 6]], [[1, 0]], [[6, 4]], [[6, 2]]], // after: 12, 1, 10, 8
      line: [[5, 1], [1, 4]],
    });
    const n = applyAction(s, { type: 'play', player: 0, tile: [4, 5], end: 'right' });
    // Player 1 (team 1) has 1 → team 1 scores players 0 + 2 = 22.
    expect(n.roundResult).toMatchObject({ winner: 1, winningTeam: 1, points: 22, nextStarter: 1, blocker: 0 });
    expect(n.scores).toEqual([0, 22]);
  });

  it('tie between opponents: nobody scores, the blocker starts next', () => {
    const s = setup({
      mode: 'block4',
      hands: [[[4, 5], [6, 0]], [[6, 0]], [[6, 6]], [[6, 2]]], // after: 6, 6, 12, 8
      line: [[5, 1], [1, 4]],
      scores: [40, 30],
    });
    const n = applyAction(s, { type: 'play', player: 0, tile: [4, 5], end: 'right' });
    expect(n.roundResult).toMatchObject({ winner: null, winningTeam: null, points: 0, nextStarter: 0, blocker: 0 });
    expect(n.scores).toEqual([40, 30]);
  });

  it('tie between opponents, the other side blocked: nobody scores, and the blocker (not me) starts next', () => {
    // Me (0) 4, my partner (2) 6, the opponent who blocks (1) ends on 4, the other opponent (3) 10.
    const s = setup({
      mode: 'block4',
      hands: [[[2, 2]], [[5, 3], [0, 4]], [[6, 0]], [[6, 4]]],
      line: [[5, 1], [1, 5]],
      current: 1,
      scores: [40, 30],
    });
    const n = applyAction(s, { type: 'play', player: 1, tile: [5, 3], end: 'right' });
    expect(n.roundResult).toMatchObject({ reason: 'blocked', winner: null, points: 0, pips: [4, 4, 6, 10], blocker: 1, nextStarter: 1 });
    expect(n.scores).toEqual([40, 30]);
    const next = startNextRound(n, mulberry32(3));
    expect(next.current).toBe(1);
    expect(next.mustOpenWith).toBeNull();
  });

  it('partners tie for lowest: the blocker wins and starts', () => {
    const s = setup({
      mode: 'block4',
      // Player 3 blocks; partners 1 and 3 both end on 2.
      hands: [[[6, 6]], [[0, 2]], [[6, 6]], [[4, 5], [2, 0]]],
      line: [[5, 1], [1, 4]],
      current: 3,
    });
    const n = applyAction(s, { type: 'play', player: 3, tile: [4, 5], end: 'right' });
    expect(n.roundResult?.pips).toEqual([12, 2, 12, 2]);
    // The blocker is one of the two: they start, not their partner.
    expect(n.roundResult).toMatchObject({ winner: 3, winningTeam: 1, points: 24, nextStarter: 3 });
  });

  it('partners tie for lowest, the other side blocked: the first of them after the blocker wins', () => {
    const s = setup({
      mode: 'block4',
      // Player 0 blocks; opponents 1 and 3 both end on 2.
      hands: [[[4, 5], [6, 6]], [[0, 2]], [[6, 6]], [[2, 0]]],
      line: [[5, 1], [1, 4]],
    });
    const n = applyAction(s, { type: 'play', player: 0, tile: [4, 5], end: 'right' });
    expect(n.roundResult?.pips).toEqual([12, 2, 12, 2]);
    expect(n.roundResult).toMatchObject({ winner: 1, winningTeam: 1, nextStarter: 1, blocker: 0 });
  });

  it('2 players: blocked once the boneyard is empty, lowest hand wins', () => {
    const s = setup({
      mode: 'draw2',
      hands: [[[4, 5], [1, 0]], [[6, 6], [2, 2]]], // after: 1 vs 16
      line: [[5, 1], [1, 4]],
      boneyard: [],
    });
    const n = applyAction(s, { type: 'play', player: 0, tile: [4, 5], end: 'right' });
    expect(n.roundResult).toMatchObject({ reason: 'blocked', winner: 0, points: 16, nextStarter: 0 });
  });

  it('2 players: not blocked while the boneyard still has tiles', () => {
    const s = setup({
      mode: 'draw2',
      hands: [[[4, 5], [1, 0]], [[6, 6], [2, 2]]],
      line: [[5, 1], [1, 4]],
      boneyard: [[3, 3]],
    });
    const n = applyAction(s, { type: 'play', player: 0, tile: [4, 5], end: 'right' });
    expect(n.phase).toBe('playing');
    expect(n.current).toBe(1);
  });

  it('2 players: drawing the last tile can block; the last player to play is the blocker', () => {
    const s = setup({
      mode: 'draw2',
      hands: [[[1, 0]], [[6, 6]]], // 1 vs 12, nobody has a 5
      line: [[5, 5]],
      boneyard: [[3, 3]],
      current: 1,
      lastPlayed: 0,
    });
    const n = applyAction(s, { type: 'draw', player: 1 });
    expect(n.roundResult).toMatchObject({ reason: 'blocked', blocker: 0, winner: 0, points: 18 });
  });
});

describe('winning the game', () => {
  it('2 players: reaching 100 ends the game', () => {
    const s = setup({ mode: 'draw2', hands: [[[6, 1]], [[6, 6]]], line: [[6, 6]], boneyard: [[0, 0]], scores: [90, 50] });
    const n = applyAction(s, { type: 'play', player: 0, tile: [6, 1], end: 'right' });
    expect(n.scores).toEqual([102, 50]);
    expect(n.phase).toBe('gameOver');
    expect(n.winningTeam).toBe(0);
  });

  it('4 players: 149 is not enough, 150 is', () => {
    const base = { mode: 'block4' as const, line: [[6, 6]] as [number, number][] };
    const almost = setup({ ...base, hands: [[[6, 1]], [[0, 1]], [[0, 0]], [[0, 0]]], scores: [148, 0] });
    expect(applyAction(almost, { type: 'play', player: 0, tile: [6, 1], end: 'right' }).phase).toBe('roundOver');
    const exactly = setup({ ...base, hands: [[[6, 1]], [[0, 2]], [[0, 0]], [[0, 0]]], scores: [148, 0] });
    const n = applyAction(exactly, { type: 'play', player: 0, tile: [6, 1], end: 'right' });
    expect(n.scores[0]).toBe(150);
    expect(n.phase).toBe('gameOver');
  });

  it('no actions after the game is over', () => {
    const s = setup({ mode: 'draw2', hands: [[[6, 1]], [[6, 6]]], line: [[6, 6]], boneyard: [], scores: [95, 0] });
    const n = applyAction(s, { type: 'play', player: 0, tile: [6, 1], end: 'right' });
    expect(() => applyAction(n, { type: 'pass', player: 1 })).toThrow();
  });
});

describe('turn timer', () => {
  it('plays a random valid tile', () => {
    const s = setup({
      mode: 'block4',
      hands: [[[6, 1], [6, 2], [0, 0]], [[0, 1]], [[0, 2]], [[0, 3]]],
      line: [[6, 6]],
    });
    const played = new Set<string>();
    for (let seed = 0; seed < 20; seed++) {
      const n = resolveTimeout(s, mulberry32(seed));
      expect(n.current).toBe(1);
      expect(n.hands[0]).toHaveLength(2);
      const newTile = n.line.find((p) => !(p.tile[0] === 6 && p.tile[1] === 6))!;
      played.add(String(newTile.tile));
    }
    expect(played).toEqual(new Set(['1,6', '2,6']));
  });

  it('Draw mode: draws until something fits, then plays it', () => {
    const s = setup({
      mode: 'draw2',
      hands: [[[0, 0]], [[1, 1]]],
      line: [[6, 6]],
      boneyard: [[1, 3], [2, 6], [5, 5]],
    });
    const n = resolveTimeout(s, mulberry32(1));
    expect(n.current).toBe(1);
    expect(n.boneyard).toHaveLength(1);
    expect(n.line).toHaveLength(2);
    expect(n.hands[0]).toHaveLength(2); // 0/0 + 1/3
  });

  it('passes when nothing fits and nothing to draw', () => {
    const s = setup({ mode: 'block4', hands: [[[0, 0]], [[6, 1]], [[0, 2]], [[0, 3]]], line: [[6, 6]] });
    expect(legalMoves(s, 0)).toHaveLength(0);
    expect(canPass(s, 0)).toBe(true);
    const n = resolveTimeout(s, mulberry32(1));
    expect(n.current).toBe(1);
    expect(n.line).toHaveLength(1);
  });
  it('plays the move it is given to choose', () => {
    const s = setup({
      mode: 'block4',
      hands: [[[6, 1], [6, 2], [0, 0]], [[0, 1]], [[0, 2]], [[0, 3]]],
      line: [[6, 6]],
    });
    const n = resolveTimeout(s, mulberry32(1), (st) => {
      const m = legalMoves(st, 0).find((x) => x.tile[0] === 2 || x.tile[1] === 2)!;
      return { type: 'play', player: 0, tile: m.tile, end: m.end };
    });
    expect(n.line.some((p) => p.tile[0] === 2 || p.tile[1] === 2)).toBe(true);
  });

  it('an unknown kind of move is refused', () => {
    const s = setup({ mode: 'block4', hands: [[[0, 0]], [[6, 1]], [[0, 2]], [[0, 3]]], line: [[6, 6]] });
    expect(() => applyAction(s, { type: 'explode', player: 0 } as unknown as Action)).toThrow(IllegalActionError);
  });
});

