import { describe, expect, it } from 'vitest';
import { BOT_NAMES, mulberry32, pickBotNames } from '../src';

describe('bot names', () => {
  it('gives different names that are on the list', () => {
    const names = pickBotNames(3, [], mulberry32(5));
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(BOT_NAMES).toContain(n);
  });

  it('never reuses a name already at the table', () => {
    for (let seed = 0; seed < 50; seed++) {
      expect(pickBotNames(3, ['lama', 'Bandar'], mulberry32(seed))).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/^(Lama|Bandar)$/)]),
      );
    }
  });
});
