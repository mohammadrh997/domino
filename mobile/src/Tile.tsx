import { memo } from 'react';
import Svg, { Circle, G, Line, Rect } from 'react-native-svg';
import { C } from './theme';

/** Pip spots for 0–6 on a unit square, as (x, y) in -1..1 (the same as the website). */
const SPOTS: Record<number, [number, number][]> = {
  0: [],
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};
const SPREAD = 0.25;
const PIP_R = 0.088;

/**
 * A tile drawn upright, 1 × 2 units, centred on (0, 0). Plain colours, no gradients or shadows:
 * cheap to draw, so even older phones keep up.
 */
export const TileFace = memo(function TileFace({ top, bottom }: { top: number; bottom: number }) {
  return (
    <G>
      <Rect x={-0.48} y={-0.98} width={0.96} height={1.96} rx={0.12} fill={C.tileFace} stroke={C.tileEdge} strokeWidth={0.03} />
      <Line x1={-0.32} x2={0.32} y1={0} y2={0} stroke="#b9aa86" strokeWidth={0.035} strokeLinecap="round" />
      <Circle cx={0} cy={0} r={0.045} fill="#b8913f" />
      {SPOTS[top]!.map(([x, y], i) => (
        <Circle key={`t${i}`} cx={x * SPREAD} cy={-0.5 + y * SPREAD} r={PIP_R} fill={C.pip} />
      ))}
      {SPOTS[bottom]!.map(([x, y], i) => (
        <Circle key={`b${i}`} cx={x * SPREAD} cy={0.5 + y * SPREAD} r={PIP_R} fill={C.pip} />
      ))}
    </G>
  );
});

/** A face-down tile. */
export const TileBack = memo(function TileBack() {
  return (
    <G>
      <Rect x={-0.48} y={-0.98} width={0.96} height={1.96} rx={0.12} fill={C.back} stroke="#3a0e16" strokeWidth={0.03} />
      <Rect x={-0.3} y={-0.8} width={0.6} height={1.6} rx={0.08} fill="none" stroke="rgba(216,180,106,0.55)" strokeWidth={0.05} />
    </G>
  );
});

/** A standalone upright tile, `width` points wide (twice as tall). Lying flat when `flat`. */
export const TileImage = memo(function TileImage({
  top,
  bottom,
  width,
  flat,
  back,
}: {
  top?: number;
  bottom?: number;
  width: number;
  flat?: boolean;
  back?: boolean;
}) {
  const face = back ? <TileBack /> : <TileFace top={top ?? 0} bottom={bottom ?? 0} />;
  return flat ? (
    <Svg width={width * 2} height={width} viewBox="-1.02 -0.52 2.04 1.04">
      <G rotation={90}>{face}</G>
    </Svg>
  ) : (
    <Svg width={width} height={width * 2} viewBox="-0.52 -1.02 1.04 2.04">
      {face}
    </Svg>
  );
});

/**
 * A player's tiles in one picture (cheaper than one picture per tile): standing side by side, or
 * lying on their side in a column. Null is a face-down tile. `size` is a tile's short side, in points.
 */
export const TileRow = memo(function TileRow({
  tiles,
  size,
  flat,
  gap = 3,
}: {
  tiles: readonly (readonly [number, number] | null)[];
  size: number;
  flat?: boolean;
  gap?: number;
}) {
  const n = tiles.length;
  if (n === 0) return null;
  const long = n * size + (n - 1) * gap;
  const w = flat ? size * 2 : long;
  const h = flat ? long : size * 2;
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {tiles.map((t, i) => {
        const at = i * (size + gap) + size / 2;
        const transform = flat
          ? `translate(${size} ${at}) scale(${size}) rotate(90)`
          : `translate(${at} ${size}) scale(${size})`;
        return (
          <G key={i} transform={transform}>
            {t ? <TileFace top={t[0]} bottom={t[1]} /> : <TileBack />}
          </G>
        );
      })}
    </Svg>
  );
});
