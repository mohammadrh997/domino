import { useImperativeHandle, useMemo, useRef, useState, type ComponentRef, type Ref } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { G, Rect } from 'react-native-svg';
import type { End, PlacedTile } from '@domino/engine';
// The website's own layout code: the line snakes across the table exactly the same way.
import { boundsOf, layoutLine, openerShift, rectOf, type TilePosition } from '../../packages/client/src/board/layout';
import { TileFace } from './Tile';
import { C } from './theme';

export interface Ghost {
  end: End;
  placed: PlacedTile;
}

/** What the game screen asks the board while a tile is dragged: what's under the finger. */
export interface BoardApi {
  /** The end whose glowing spot is under (or, over the board, closest to) a screen point. */
  dropTarget(x: number, y: number): End | null;
}

interface Props {
  line: readonly PlacedTile[];
  ghosts: Ghost[];
  hotEnd: End | null;
  onPickEnd: (end: End) => void;
  api: Ref<BoardApi>;
}

const keyOf = (t: PlacedTile) => `${t.tile[0]}-${t.tile[1]}`;
const transformOf = (p: TilePosition) => `translate(${p.cx} ${p.cy}) rotate(${p.rotate})`;

export function Board({ line, ghosts, hotEnd, onPickEnd, api }: Props) {
  const [size, setSize] = useState({ w: 360, h: 480 });
  const box = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0 && (width !== size.w || height !== size.h)) setSize({ w: width, h: height });
    box.current?.measureInWindow((x, y) => (origin.current = { x, y }));
  };

  // On a phone held upright the line runs top to bottom (the board is turned a quarter), like the website.
  const portrait = size.h > size.w * 0.75;
  const aspect = portrait ? size.h / size.w : size.w / size.h;
  const halfWidth = portrait
    ? Math.max(5, Math.min(8, Math.round(aspect * 3.7)))
    : Math.max(5, Math.min(10, Math.round(aspect * 6)));

  const positions = useMemo(() => layoutLine(line, halfWidth), [line, halfWidth]);
  const ghostPositions = useMemo(
    () =>
      ghosts.map((g) => {
        const extended = g.end === 'right' ? [...line, g.placed] : [g.placed, ...line];
        const index = g.end === 'right' ? line.length : 0;
        const pos = layoutLine(extended, halfWidth, openerShift(line, halfWidth)).find((p) => p.index === index)!;
        return { end: g.end, pos };
      }),
    [ghosts, line, halfWidth],
  );

  // Hold the table still: the zoom only ever zooms out during a round, and the view is centred on
  // what's been on the table (the same rules as the website, without the gliding).
  const opener = line.find((t) => t.order === 0);
  const round = opener ? `${opener.tile[0]}|${opener.tile[1]}` : '';
  const reach = useRef({ x: 0, y: 0, round, halfWidth, box: { x0: 0, y0: 0, x1: 0, y1: 0 } });
  const placed = useRef({ x: 0, y: 0, w: 0 });
  const prev = reach.current;
  const was = placed.current;
  const ghostOff = ghostPositions.some(({ pos }) => {
    const r = rectOf(pos);
    const vh = was.w / aspect;
    return r.x0 < was.x - was.w / 2 || r.x1 > was.x + was.w / 2 || r.y0 < was.y - vh / 2 || r.y1 > was.y + vh / 2;
  });
  const b = boundsOf(ghostOff ? [...positions, ...ghostPositions.map((g) => g.pos)] : positions);
  const fresh = round !== prev.round || !round || halfWidth !== prev.halfWidth;
  reach.current = {
    x: Math.max(fresh ? 0 : prev.x, -b.x0, b.x1),
    y: Math.max(fresh ? 0 : prev.y, -b.y0, b.y1),
    round,
    halfWidth,
    box: fresh
      ? b
      : { x0: Math.min(prev.box.x0, b.x0), y0: Math.min(prev.box.y0, b.y0), x1: Math.max(prev.box.x1, b.x1), y1: Math.max(prev.box.y1, b.y1) },
  };
  const r = reach.current;
  const pad = 1;
  let target = Math.max(2 * halfWidth + 4, 2 * (r.x + pad));
  target = Math.max(target, Math.max(target / aspect, 2 * (r.y + pad)) * aspect);
  {
    const middle = { x: (r.box.x0 + r.box.x1) / 2, y: (r.box.y0 + r.box.y1) / 2 };
    const vw = target;
    const vh = target / aspect;
    const edge = 0.5;
    const offCentre = Math.abs(middle.x - was.x) > vw * 0.08 || Math.abs(middle.y - was.y) > vh * 0.08;
    const tooClose =
      r.box.x0 < was.x - vw / 2 + edge || r.box.x1 > was.x + vw / 2 - edge || r.box.y0 < was.y - vh / 2 + edge || r.box.y1 > was.y + vh / 2 - edge;
    if (fresh || was.w !== target || offCentre || tooClose) placed.current = { ...middle, w: target };
  }
  const { w, x: cx, y: cy } = placed.current;
  const h = w / aspect;
  const viewBox = portrait ? `${-cy - h / 2} ${cx - w / 2} ${h} ${w}` : `${cx - w / 2} ${cy - h / 2} ${w} ${h}`;

  /** A point on the table (board units) to a point on screen. */
  const toScreen = (X: number, Y: number) => {
    const o = origin.current;
    if (portrait) {
      const s = size.w / h;
      return { x: o.x + (-Y - (-cy - h / 2)) * s, y: o.y + (X - (cx - w / 2)) * s };
    }
    const s = size.w / w;
    return { x: o.x + (X - (cx - w / 2)) * s, y: o.y + (Y - (cy - h / 2)) * s };
  };

  useImperativeHandle(api, () => ({
    dropTarget(x, y) {
      const o = origin.current;
      const overBoard = x >= o.x && x <= o.x + size.w && y >= o.y && y <= o.y + size.h;
      let best: End | null = null;
      let bestD = Infinity;
      const unit = portrait ? size.w / h : size.w / w;
      for (const g of ghostPositions) {
        const c = toScreen(g.pos.cx, g.pos.cy);
        const d = Math.hypot(c.x - x, c.y - y);
        // Right over a spot (a generous finger's width around it), or anywhere over the board: the closest.
        if ((d < unit * 1.6 || overBoard) && d < bestD) {
          bestD = d;
          best = g.end;
        }
      }
      return best;
    },
  }));

  const newest = line.reduce((m, t) => Math.max(m, t.order), -1);

  return (
    <View ref={box} style={StyleSheet.absoluteFill} onLayout={onLayout}>
      {line.length === 0 && ghosts.length === 0 && <Text style={styles.empty}>Waiting for the first tile…</Text>}
      <Svg width={size.w} height={size.h} viewBox={viewBox}>
        <G transform={portrait ? 'rotate(90)' : undefined}>
          {positions.map((p) => {
            const t = line[p.index]!;
            return (
              <G key={keyOf(t)} transform={transformOf(p)}>
                <TileFace top={p.top} bottom={p.bottom} />
                {t.order === newest && (
                  <Rect x={-0.5} y={-1} width={1} height={2} rx={0.13} fill="none" stroke={C.brassHi} strokeWidth={0.07} opacity={0.9} />
                )}
              </G>
            );
          })}
          {ghostPositions.map(({ end, pos }) => (
            <G key={end} transform={transformOf(pos)} onPress={() => onPickEnd(end)}>
              <Rect x={-1.1} y={-1.6} width={2.2} height={3.2} fill="transparent" />
              <G opacity={0.55}>
                <TileFace top={pos.top} bottom={pos.bottom} />
              </G>
              <Rect
                x={-0.55}
                y={-1.05}
                width={1.1}
                height={2.1}
                rx={0.16}
                fill={hotEnd === end ? 'rgba(241,215,154,0.3)' : 'none'}
                stroke={C.brassHi}
                strokeWidth={hotEnd === end ? 0.1 : 0.07}
                strokeDasharray={hotEnd === end ? undefined : [0.18, 0.1]}
              />
            </G>
          ))}
        </G>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {
    position: 'absolute',
    alignSelf: 'center',
    top: '46%',
    color: 'rgba(244,234,211,0.45)',
    fontStyle: 'italic',
  },
});
