import { mulberry32, newGame, tile, type GameState, type Mode, type PlacedTile, type Tile } from '../src';

type Pair = [number, number];

/**
 * Build a mid-round state by hand.
 * `line` is given left-to-right as oriented pairs, e.g. [[3,6],[6,6],[6,1]].
 */
export function setup(opts: {
  mode: Mode;
  hands: Pair[][];
  line?: Pair[];
  boneyard?: Pair[];
  current?: number;
  scores?: number[];
  lastPlayed?: number | null;
}): GameState {
  const base = newGame(opts.mode, mulberry32(1));
  const line: PlacedTile[] = (opts.line ?? []).map(([l, r], i) => ({
    tile: tile(l, r),
    left: l,
    right: r,
    player: 0,
    order: i,
  }));
  return {
    ...base,
    hands: opts.hands.map((h) => h.map(([a, b]) => tile(a, b) as Tile)),
    line,
    boneyard: (opts.boneyard ?? []).map(([a, b]) => tile(a, b)),
    current: opts.current ?? 0,
    scores: opts.scores ?? [0, 0],
    mustOpenWith: null,
    lastPlayed: opts.lastPlayed ?? (line.length ? 0 : null),
  };
}
