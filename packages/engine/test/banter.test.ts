import { describe, expect, it } from 'vitest';
import { applyAction, banterMoments, BotBanter, BOT_LINES, REACTIONS, slowAfterMs, type Action } from '../src';
import { setup } from './helpers';

describe('bot banter', () => {
  it('going out is a good play; going out straight after an opponent makes their tile a bad one', () => {
    const s = setup({ mode: 'draw2', hands: [[[6, 1], [2, 3]], [[1, 4]]], line: [[6, 6]], boneyard: [[5, 5]] });
    const a = applyAction(s, { type: 'play', player: 0, tile: [6, 1], end: 'right' });
    const out: Action = { type: 'play', player: 1, tile: [1, 4], end: 'right' };
    const b = applyAction(a, out);
    expect(banterMoments(a, b, out)).toEqual([
      { kind: 'good', about: 1 },
      { kind: 'bad', about: 0 },
    ]);
  });

  it('having to draw right after an opponent played: they played well, or you are stuck', () => {
    const s = setup({ mode: 'draw2', hands: [[[6, 1], [2, 3]], [[5, 4], [0, 0]]], line: [[6, 6]], boneyard: [[5, 5], [3, 3]] });
    const a = applyAction(s, { type: 'play', player: 0, tile: [6, 1], end: 'right' });
    const draw: Action = { type: 'draw', player: 1 };
    const b = applyAction(a, draw);
    expect(banterMoments(a, b, draw)).toEqual([
      { kind: 'good', about: 0 },
      { kind: 'bad', about: 1 },
    ]);
    // A second draw in a row is the same moment: nothing new to say.
    expect(banterMoments(b, applyAction(b, draw), draw)).toEqual([]);
  });

  it('an ordinary play is nothing to talk about', () => {
    const s = setup({ mode: 'draw2', hands: [[[6, 1], [2, 3]], [[1, 4], [0, 0]]], line: [[6, 6]], boneyard: [[5, 5]] });
    const play: Action = { type: 'play', player: 0, tile: [6, 1], end: 'right' };
    expect(banterMoments(s, applyAction(s, play), play)).toEqual([]);
  });

  it('a bot never comments on itself, waits between lines, and only hurries people', () => {
    let now = 0;
    const banter = new BotBanter(20_000, () => 0, () => now);
    const s = setup({ mode: 'block4', hands: [[[6, 1]], [[5, 5]], [[6, 4]], [[3, 0]]], line: [[6, 6]] });
    const bots = [false, true, false, true];
    const line = banter.slow(s, 0, bots);
    expect(line?.seat).toBe(1); // an opponent bot
    expect(BOT_LINES.slow).toContain(line?.text);
    expect(banter.slow(s, 0, bots)).toBeNull(); // too soon
    now = 20_000;
    expect(banter.slow(s, 1, bots)).toBeNull(); // bots aren't slow
    expect(banter.slow(s, 2, bots)?.seat).toBe(1);
  });

  it('does not say the same line twice in a row, and people can send every bot line', () => {
    let now = 0;
    const banter = new BotBanter(0, () => 0, () => (now += 1));
    const s = setup({ mode: 'block4', hands: [[[6, 1]], [[5, 5]], [[6, 4]], [[3, 0]]], line: [[6, 6]] });
    const bots = [false, true, false, true];
    const said = [0, 1, 2, 3].map(() => banter.slow(s, 0, bots)?.text);
    for (let i = 1; i < said.length; i++) expect(said[i]).not.toBe(said[i - 1]);
    for (const text of Object.values(BOT_LINES).flat()) expect(REACTIONS).toContain(text);
  });

  it('hurries after most of the turn clock, or 15 seconds with no clock', () => {
    expect(slowAfterMs(30)).toBe(18_000);
    expect(slowAfterMs(0)).toBe(15_000);
  });
});
