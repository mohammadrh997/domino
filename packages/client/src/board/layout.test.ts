import { describe, expect, it } from 'vitest';
import { applyAction, botAction, mulberry32, newGame, type GameState } from '@domino/engine';
import { layoutLine, openerShift, overlaps, rectOf, type TilePosition } from './layout';

/** Play bot rounds and collect every line seen along the way. */
function lines(seeds: number, mode: 'draw2' | 'block4') {
  const out: GameState['line'][] = [];
  for (let seed = 0; seed < seeds; seed++) {
    const rng = mulberry32(seed);
    let s = newGame(mode, rng);
    while (s.phase === 'playing') {
      s = applyAction(s, botAction(s, rng));
      out.push(s.line);
    }
  }
  return out;
}

function touching(a: TilePosition, b: TilePosition): boolean {
  const ra = rectOf(a);
  const rb = rectOf(b);
  const eps = 1e-6;
  const xTouch = Math.abs(ra.x1 - rb.x0) < eps || Math.abs(rb.x1 - ra.x0) < eps;
  const yTouch = Math.abs(ra.y1 - rb.y0) < eps || Math.abs(rb.y1 - ra.y0) < eps;
  const xOverlap = ra.x0 < rb.x1 - eps && rb.x0 < ra.x1 - eps;
  const yOverlap = ra.y0 < rb.y1 - eps && rb.y0 < ra.y1 - eps;
  return (xTouch && yOverlap) || (yTouch && xOverlap);
}

describe('board layout', () => {
  const all = [...lines(150, 'block4'), ...lines(150, 'draw2')];

  for (const halfWidth of [3, 4, 6, 8, 9, 10]) {
    it(`no two tiles overlap (half width ${halfWidth})`, () => {
      for (const line of all) {
        const pos = layoutLine(line, halfWidth);
        expect(pos).toHaveLength(line.length);
        const rects = pos.map(rectOf);
        for (let i = 0; i < rects.length; i++)
          for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i]!, rects[j]!)).toBe(false);
      }
    });

    it(`neighbouring tiles in the line touch (half width ${halfWidth})`, () => {
      for (const line of all) {
        const byIndex = new Map(layoutLine(line, halfWidth).map((p) => [p.index, p]));
        for (let i = 1; i < line.length; i++) {
          expect(touching(byIndex.get(i - 1)!, byIndex.get(i)!)).toBe(true);
        }
      }
    });
  }

  it('a double straight after a corner sits centred across the corner tile', () => {
    let seen = 0;
    for (const halfWidth of [3, 6, 9]) {
      for (const line of all) {
        const opener = line.reduce((best, t, i) => (t.order < line[best]!.order ? i : best), 0);
        const byIndex = new Map(layoutLine(line, halfWidth).map((p) => [p.index, p]));
        for (const p of byIndex.values()) {
          const t = line[p.index]!;
          if (t.left !== t.right || p.rotate !== -90 || p.index === opener) continue;
          // The tile before it, towards the opener, is the corner it follows.
          const before = byIndex.get(p.index > opener ? p.index - 1 : p.index + 1)!;
          if (before.rotate !== 0 || before.cy === p.cy) continue; // not after a corner
          seen++;
          expect(p.cx).toBeCloseTo(before.cx);
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('touching halves of neighbouring tiles show the same number', () => {
    // Centre of each half in board units, with the pip shown there.
    const halves = (p: TilePosition) =>
      p.rotate === 0
        ? [
            { x: p.cx, y: p.cy - 0.5, v: p.top },
            { x: p.cx, y: p.cy + 0.5, v: p.bottom },
          ]
        : [
            { x: p.cx - 0.5, y: p.cy, v: p.top },
            { x: p.cx + 0.5, y: p.cy, v: p.bottom },
          ];
    const distToRect = (x: number, y: number, p: TilePosition) => {
      const r = rectOf(p);
      const dx = Math.max(r.x0 - x, 0, x - r.x1);
      const dy = Math.max(r.y0 - y, 0, y - r.y1);
      return Math.hypot(dx, dy);
    };
    // The half of `a` nearest to `b`; ties (a corner beside a double) go to the half nearer b's centre.
    const score = (h: { x: number; y: number }, b: TilePosition) =>
      distToRect(h.x, h.y, b) + 0.001 * Math.hypot(h.x - b.cx, h.y - b.cy);
    const facing = (a: TilePosition, b: TilePosition) =>
      halves(a).reduce((best, h) => (score(h, b) < score(best, b) ? h : best));

    for (const halfWidth of [3, 6, 9]) {
      for (const line of all) {
        const byIndex = new Map(layoutLine(line, halfWidth).map((p) => [p.index, p]));
        for (let i = 1; i < line.length; i++) {
          const a = byIndex.get(i - 1)!;
          const b = byIndex.get(i)!;
          const shared = line[i]!.left;
          expect(facing(a, b).v).toBe(shared);
          expect(facing(b, a).v).toBe(shared);
        }
      }
    }
  });

  it('every tile shows its own pips', () => {
    for (const line of all.slice(0, 500)) {
      for (const p of layoutLine(line, 4)) {
        const t = line[p.index]!;
        expect([p.top, p.bottom].sort()).toEqual([t.left, t.right].sort());
      }
    }
  });
});

describe('the line shifting over', () => {
  // A chain played only on the right of the opener: 6|6, 6|5, 5|4, 4|3, 3|2, 2|1, 1|0.
  const tiles: [number, number][] = [[6, 6], [6, 5], [5, 4], [4, 3], [3, 2], [2, 1], [1, 0]];
  const oneSided = tiles.map(([a, b], i) => ({ tile: [a, b] as const, left: a, right: b, player: 0, order: i }));

  it('stays in the middle while the line is short', () => {
    expect(openerShift(oneSided.slice(0, 3) as never, 8)).toBe(0);
  });

  it('shifts towards the empty side before the long side would turn, and keeps going straight', () => {
    const line = oneSided as never;
    expect(openerShift(line, 8)).toBeLessThan(0);
    const pos = layoutLine(line, 8);
    // All seven still on the first row: no turn.
    expect(pos.every((p) => p.cy === 0)).toBe(true);
    // And they still fit inside the row.
    const r = pos.map(rectOf);
    expect(Math.min(...r.map((x) => x.x0))).toBeGreaterThanOrEqual(-8);
    expect(Math.max(...r.map((x) => x.x1))).toBeLessThanOrEqual(8);
  });

  it('never moves again once it has shifted', () => {
    const at = openerShift(oneSided.slice(0, 6) as never, 8);
    expect(at).toBeLessThan(0);
    expect(openerShift(oneSided as never, 8)).toBe(at);
  });
});
