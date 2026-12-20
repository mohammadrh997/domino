import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type Ref } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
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
  /** Your seat and the table size, so a new tile slides in from the player who played it. */
  me: number;
  players: number;
  /** Name per seat for the last tile's tag ("You" for yours). */
  names: string[];
  /** A tile slammed down, this hard (0–1; a new id for each slam): the tiles right around it get knocked. */
  shake: { id: number; power: number } | null;
  /** Screen points on the left and on the right kept free of tiles: the side players sit there. */
  sideGuard?: number;
}

/**
 * The same timings as the website. Everything that moves is drawn on a little layer of its own and
 * moved by the phone itself (not redrawn every frame), so the board is only drawn again when a tile
 * settles: smooth on older phones too.
 */
const NATIVE = Platform.OS !== 'web';
/** A slammed tile hits the table this long after it starts sliding in. */
export const SLAM_LAND_MS = 420;
const SLIDE_MS = 650;
const LEAVE_MS = 500;
const GLIDE_MS = 450;
const CAMERA_MS = 450;
/** How far off the table a new tile starts, towards its player (board units). */
const SEAT_DISTANCE = 10;

const slideEase = Easing.bezier(0.2, 0.7, 0.25, 1.05);
const leaveEase = Easing.bezier(0.5, 0, 0.75, 0.4);
const placeEase = Easing.bezier(0.33, 1, 0.68, 1);

/** Where on screen a player sits, as a direction. Play passes to the right. */
function seatDirection(player: number, me: number, players: number): [number, number] {
  const rel = (player - me + players) % players;
  if (players === 2) return rel === 0 ? [0, 1] : [0, -1];
  return ([[0, 1], [1, 0], [0, -1], [-1, 0]] as [number, number][])[rel]!;
}

const keyOf = (t: PlacedTile) => `${t.tile[0]}-${t.tile[1]}`;
const idOf = (t: PlacedTile) => `${keyOf(t)}@${t.order}`;

type Box = { x0: number; y0: number; x1: number; y1: number };
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** A tile lying on the table. Glides to a new place when the line shifts over (like the website). */
const Placed = memo(function Placed({ cx, cy, rotate, top, bottom, glide }: { cx: number; cy: number; rotate: number; top: number; bottom: number; glide: boolean }) {
  const [at, setAt] = useState({ cx, cy, rotate });
  const atRef = useRef(at);
  atRef.current = at;
  useEffect(() => {
    const from = atRef.current;
    if (from.cx === cx && from.cy === cy && from.rotate === rotate) return;
    if (!glide) {
      setAt({ cx, cy, rotate });
      return;
    }
    let frame = 0;
    const begin = Date.now();
    const step = () => {
      const t = Math.min(1, (Date.now() - begin) / GLIDE_MS);
      const k = placeEase(t);
      setAt({ cx: from.cx + (cx - from.cx) * k, cy: from.cy + (cy - from.cy) * k, rotate: from.rotate + (rotate - from.rotate) * k });
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    const done = setTimeout(() => setAt({ cx, cy, rotate }), GLIDE_MS + 80);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(done);
    };
  }, [cx, cy, rotate, glide]);
  const p = glide ? at : { cx, cy, rotate };
  return (
    <G transform={`translate(${p.cx} ${p.cy}) rotate(${p.rotate})`}>
      <TileFace top={top} bottom={bottom} />
    </G>
  );
});

/** Where a tile sits on screen: its centre, the size of one board unit, and its turn. */
interface Spot {
  x: number;
  y: number;
  unit: number;
  angle: number;
}

/** A tile on the move, on its own layer: sliding in, going back, knocked by a slam, or jolted. */
interface Float {
  id: string;
  /** The tile on the line it stands in for (hidden there meanwhile); none for one going back. */
  tileKey: string | null;
  kind: 'in' | 'out' | 'knock' | 'jolt';
  pos: TilePosition;
  /** Screen points: where it comes from / goes to / is pushed to. */
  dx: number;
  dy: number;
  turn: number;
  force: number;
  delay: number;
  ring: boolean;
  /** A slam landed on it while it was still sliding in. */
  jolt: number;
}

function FloatTile({ f, spot, onDone }: { f: Float; spot: Spot; onDone: (id: string) => void }) {
  const v = useState(() => new Animated.Value(0))[0];
  const lift = useState(() => new Animated.Value(0))[0];
  const jolt = useState(() => new Animated.Value(1))[0];
  const joltAnim = () =>
    Animated.sequence([
      Animated.timing(jolt, { toValue: 1.12, duration: 0, useNativeDriver: NATIVE }),
      Animated.timing(jolt, { toValue: 0.94, duration: 65, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
      Animated.timing(jolt, { toValue: 1.02, duration: 91, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
      Animated.timing(jolt, { toValue: 1, duration: 104, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
    ]);
  useEffect(() => {
    const t = (to: number, duration: number, easing: (x: number) => number, value = v) =>
      Animated.timing(value, { toValue: to, duration, easing, useNativeDriver: NATIVE });
    const anim =
      f.kind === 'in'
        ? t(1, SLIDE_MS, slideEase)
        : f.kind === 'out'
          ? t(1, LEAVE_MS, leaveEase)
          : f.kind === 'knock'
            ? // Knocked flying, lands scattered, lies there a moment, then slides back into line.
              Animated.sequence([
                Animated.delay(f.delay),
                Animated.parallel([
                  Animated.sequence([t(0.85, 119, Easing.bezier(0.1, 0.8, 0.3, 1)), t(1, 119, Easing.ease)]),
                  Animated.sequence([t(1, 119, Easing.linear, lift), t(0, 119, Easing.linear, lift)]),
                ]),
                Animated.delay(612),
                t(0, 850, Easing.bezier(0.45, 0, 0.25, 1)),
              ])
            : joltAnim();
    anim.start(({ finished }) => finished && onDone(f.id));
    return () => anim.stop();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (f.jolt && f.kind === 'in') joltAnim().start();
  }, [f.jolt]); // eslint-disable-line react-hooks/exhaustive-deps

  const S = 2.4 * spot.unit;
  let style: object;
  if (f.kind === 'in')
    style = {
      opacity: v.interpolate({ inputRange: [0, 0.75, 1], outputRange: [0.35, 1, 1], extrapolate: 'clamp' }),
      transform: [
        { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [f.dx, 0] }) },
        { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [f.dy, 0] }) },
        { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['8deg', '0deg'] }) },
        { scale: Animated.multiply(v.interpolate({ inputRange: [0, 1], outputRange: [1.15, 1] }), jolt) },
      ],
    };
  else if (f.kind === 'out')
    style = {
      opacity: v.interpolate({ inputRange: [0, 0.3, 1], outputRange: [1, 0.9, 0], extrapolate: 'clamp' }),
      transform: [
        { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, f.dx] }) },
        { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, f.dy] }) },
        { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '8deg'] }) },
        { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.15] }) },
      ],
    };
  else if (f.kind === 'knock')
    style = {
      transform: [
        { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, f.dx] }) },
        { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, f.dy] }) },
        { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${f.turn}deg`] }) },
        { scale: lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + 0.1 * f.force] }) },
      ],
    };
  else style = { transform: [{ scale: jolt }] };

  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: spot.x - S / 2, top: spot.y - S / 2, width: S, height: S }, style]}>
      <Svg width={S} height={S} viewBox="-1.2 -1.2 2.4 2.4">
        <G transform={`rotate(${spot.angle})`}>
          <TileFace top={f.pos.top} bottom={f.pos.bottom} />
          {f.ring && <Rect x={-0.5} y={-1} width={1} height={2} rx={0.13} fill="none" stroke={C.brassHi} strokeWidth={0.1} />}
        </G>
      </Svg>
    </Animated.View>
  );
}

/** The ring around the last tile: bright when it lands, settling to a soft glow (website: last-glow). */
function LastRing({ spot }: { spot: Spot }) {
  const o = useState(() => new Animated.Value(1))[0];
  useEffect(() => {
    const a = Animated.timing(o, { toValue: 0.55, duration: 2400, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE });
    a.start();
    return () => a.stop();
  }, [o]);
  const S = 2.4 * spot.unit;
  return (
    <Animated.View pointerEvents="none" style={{ position: 'absolute', left: spot.x - S / 2, top: spot.y - S / 2, width: S, height: S, opacity: o }}>
      <Svg width={S} height={S} viewBox="-1.2 -1.2 2.4 2.4">
        <G transform={`rotate(${spot.angle})`}>
          <Rect x={-0.5} y={-1} width={1} height={2} rx={0.13} fill="none" stroke={C.brassHi} strokeWidth={0.07} />
        </G>
      </Svg>
    </Animated.View>
  );
}

/** Who played the last tile: a small name tag on their side of it, fading in once the tile lands. */
function LastTag({ name, x, y, w, h }: { name: string; x: number; y: number; w: number; h: number }) {
  const o = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    const a = Animated.timing(o, { toValue: 1, duration: 300, delay: 450, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE });
    a.start();
    return () => a.stop();
  }, [o]);
  return (
    <Animated.View pointerEvents="none" style={[styles.tag, { left: x, top: y, width: w, height: h, opacity: o }]}>
      <Text style={styles.tagText} numberOfLines={1}>
        {name}
      </Text>
    </Animated.View>
  );
}

/** The spots you can play on gently pulse (the phone does it on its own: no redrawing). */
function Pulse({ children }: { children: React.ReactNode }) {
  const o = useState(() => new Animated.Value(0.45))[0];
  useEffect(() => {
    const a = Animated.loop(
      Animated.sequence([
        Animated.timing(o, { toValue: 0.85, duration: 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: NATIVE }),
        Animated.timing(o, { toValue: 0.45, duration: 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: NATIVE }),
      ]),
    );
    a.start();
    return () => a.stop();
  }, [o]);
  return (
    <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { opacity: o }]}>
      {children}
    </Animated.View>
  );
}

export function Board({ line, ghosts, hotEnd, onPickEnd, api, me, players, names, shake, sideGuard = 0 }: Props) {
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
  // How much of the view's width the tiles may use, with the side players' strips kept clear. Across
  // the screen is the table's height when it's turned (upright) and its width when it isn't.
  const usable = Math.max(0.5, (size.w - 2 * sideGuard) / size.w);
  const spanX = portrait ? 1 : usable;
  const spanY = portrait ? usable : 1;
  // The rows are as long as the room between the side players allows (upright: long rows down the
  // screen, so the line doesn't stack up sideways into them and make the whole board zoom out).
  const fitAspect = portrait ? size.h / (size.w * usable) : (size.w * usable) / size.h;
  const halfWidth = portrait
    ? Math.max(5, Math.min(8, Math.round(fitAspect * 3.7)))
    : Math.max(5, Math.min(10, Math.round(fitAspect * 6)));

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
  // what's been on the table (the same rules as the website).
  const opener = line.find((t) => t.order === 0);
  const round = opener ? `${opener.tile[0]}|${opener.tile[1]}` : '';
  const reach = useRef({ x: 0, y: 0, round, halfWidth, box: { x0: 0, y0: 0, x1: 0, y1: 0 } });
  const placed = useRef({ x: 0, y: 0, w: 0 });
  const prev = reach.current;
  const was = placed.current;
  const ghostOff = ghostPositions.some(({ pos }) => {
    const r = rectOf(pos);
    const vw = was.w * spanX;
    const vh = (was.w / aspect) * spanY;
    return r.x0 < was.x - vw / 2 || r.x1 > was.x + vw / 2 || r.y0 < was.y - vh / 2 || r.y1 > was.y + vh / 2;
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
  // Big enough for everything played this round (the view is centred on it, so its own size counts,
  // not how far it reaches from the first tile).
  const spanW = r.box.x1 - r.box.x0;
  const spanH = r.box.y1 - r.box.y0;
  let target = Math.max(2 * halfWidth + 4, (spanW + 2 * pad) / spanX);
  target = Math.max(target, ((spanH + 2 * pad) * aspect) / spanY);
  {
    const middle = { x: (r.box.x0 + r.box.x1) / 2, y: (r.box.y0 + r.box.y1) / 2 };
    const vw = target * spanX;
    const vh = (target / aspect) * spanY;
    const edge = 0.5;
    const offCentre = Math.abs(middle.x - was.x) > vw * 0.08 || Math.abs(middle.y - was.y) > vh * 0.08;
    const tooClose =
      r.box.x0 < was.x - vw / 2 + edge || r.box.x1 > was.x + vw / 2 - edge || r.box.y0 < was.y - vh / 2 + edge || r.box.y1 > was.y + vh / 2 - edge;
    if (fresh || was.w !== target || offCentre || tooClose) placed.current = { ...middle, w: target };
  }
  const { w, x: cx, y: cy } = placed.current;
  const h = w / aspect;
  const viewBox = portrait ? `${-cy - h / 2} ${cx - w / 2} ${h} ${w}` : `${cx - w / 2} ${cy - h / 2} ${w} ${h}`;
  /** Screen points per board unit. */
  const unit = portrait ? size.w / h : size.w / w;

  /** A point on the table (board units) to a point on the board (screen points from its corner). */
  const toLocal = (X: number, Y: number) =>
    portrait ? { x: (cy - Y) * unit + size.w / 2, y: (X - cx) * unit + size.h / 2 } : { x: (X - cx) * unit + size.w / 2, y: (Y - cy) * unit + size.h / 2 };
  const spotOf = (p: TilePosition): Spot => ({ ...toLocal(p.cx, p.cy), unit, angle: p.rotate + (portrait ? 90 : 0) });
  const localBox = (rb: Box): Box => {
    const a = toLocal(rb.x0, rb.y0);
    const c = toLocal(rb.x1, rb.y1);
    return { x0: Math.min(a.x, c.x), y0: Math.min(a.y, c.y), x1: Math.max(a.x, c.x), y1: Math.max(a.y, c.y) };
  };

  useImperativeHandle(api, () => ({
    dropTarget(x, y) {
      const o = origin.current;
      const overBoard = x >= o.x && x <= o.x + size.w && y >= o.y && y <= o.y + size.h;
      let best: End | null = null;
      let bestD = Infinity;
      for (const g of ghostPositions) {
        const c = toLocal(g.pos.cx, g.pos.cy);
        const d = Math.hypot(o.x + c.x - x, o.y + c.y - y);
        // Right over a spot (a generous finger's width around it), or anywhere over the board: the closest.
        if ((d < unit * 1.6 || overBoard) && d < bestD) {
          bestD = d;
          best = g.end;
        }
      }
      return best;
    },
  }));

  // ---- The camera: zooming out and sliding over glide instead of jumping (a new round just snaps) ----
  const shape = `${halfWidth}:${aspect}:${usable}:${line.length === 0}`;
  const camK = useState(() => new Animated.Value(1))[0];
  const camX = useState(() => new Animated.Value(0))[0];
  const camY = useState(() => new Animated.Value(0))[0];
  const lastAim = useRef({ x: cx, y: cy, w, shape });
  useLayoutEffect(() => {
    const a = lastAim.current;
    lastAim.current = { x: cx, y: cy, w, shape };
    if (a.shape !== shape || (a.x === cx && a.y === cy && a.w === w)) {
      // The board changed shape (or nothing moved): show the new view as it is. A glide cut short
      // here would otherwise stay half done and leave the tiles off to one side.
      camK.setValue(1);
      camX.setValue(0);
      camY.setValue(0);
      return;
    }
    // Drawn for the new view, then made to look like the old one, and eased back to plain.
    const unitWas = (unit * w) / a.w;
    const [dX, dY] = [cx - a.x, cy - a.y];
    const [sx, sy] = portrait ? [-dY, dX] : [dX, dY];
    camK.setValue(w / a.w);
    camX.setValue(sx * unitWas);
    camY.setValue(sy * unitWas);
    const anim = Animated.parallel(
      [camK, camX, camY].map((v, i) =>
        Animated.timing(v, { toValue: i === 0 ? 1 : 0, duration: CAMERA_MS, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE }),
      ),
    );
    anim.start();
    return () => anim.stop();
  }, [cx, cy, w, shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const glide = lastAim.current.shape === shape;

  // ---- Tiles coming and going: a new one slides in from its player, a step back sends it home ----
  const newest = line.reduce((m, t) => Math.max(m, t.order), -1);
  const newestTile = line.find((t) => t.order === newest);
  const [floats, setFloats] = useState<Record<string, Float>>({});
  const sig = line.map(idOf).join(',');
  const [seen, setSeen] = useState({ sig, line, slid: newestTile ? idOf(newestTile) : null });
  if (seen.sig !== sig) {
    const before = seen.line;
    const here = new Set(line.map(keyOf));
    const gone = before.filter((t) => !here.has(keyOf(t)));
    const back = line.length === before.length - 1 && gone.length === 1;
    let slid = seen.slid;
    const add: Float[] = [];
    const base = { turn: 0, force: 0, delay: 0, jolt: 0 };
    if (back) {
      const t = gone[0]!;
      const pos = layoutLine(before, halfWidth).find((p) => before[p.index] === t);
      const [sx, sy] = seatDirection(t.player, me, players);
      if (pos) add.push({ ...base, id: `out:${idOf(t)}:${sig}`, tileKey: null, kind: 'out', pos, dx: sx * SEAT_DISTANCE * unit, dy: sy * SEAT_DISTANCE * unit, ring: false });
      slid = newestTile ? idOf(newestTile) : null;
    } else if (newestTile && idOf(newestTile) !== slid) {
      const pos = positions.find((p) => line[p.index] === newestTile)!;
      const [sx, sy] = seatDirection(newestTile.player, me, players);
      add.push({ ...base, id: `in:${idOf(newestTile)}`, tileKey: keyOf(newestTile), kind: 'in', pos, dx: sx * SEAT_DISTANCE * unit, dy: sy * SEAT_DISTANCE * unit, ring: true });
      slid = idOf(newestTile);
    }
    setSeen({ sig, line, slid });
    // Tiles no longer on the line stop moving (a new round); the rest carry on.
    setFloats((fs) => {
      const next: Record<string, Float> = {};
      for (const f of Object.values(fs)) if (f.kind === 'out' || (f.tileKey && here.has(f.tileKey))) next[f.id] = f;
      for (const f of add) {
        for (const k of Object.keys(next)) if (f.tileKey && next[k]!.tileKey === f.tileKey) delete next[k];
        next[f.id] = f;
      }
      return next;
    });
  }
  const done = (id: string) =>
    setFloats((fs) => {
      if (!fs[id]) return fs;
      const { [id]: _, ...rest } = fs;
      return rest;
    });

  // ---- A slam: once the tile lands, it jolts and knocks the tiles right around it ----
  const latest = useRef({ positions, line, newestTile, toLocal, unit });
  latest.current = { positions, line, newestTile, toLocal, unit };
  useEffect(() => {
    if (!shake) return;
    const timer = setTimeout(() => {
      const { positions: ps, line: ln, newestTile: hitTile, toLocal: at, unit: u } = latest.current;
      if (!hitTile) return;
      const hitPos = ps.find((p) => ln[p.index] === hitTile);
      if (!hitPos) return;
      const power = shake.power;
      const hit = at(hitPos.cx, hitPos.cy);
      const tileLen = 2 * u;
      const reachPx = tileLen * 3.2 * (0.6 + 0.4 * power);
      const add: Float[] = [];
      for (const p of ps) {
        const t = ln[p.index]!;
        if (t === hitTile) continue;
        const c = at(p.cx, p.cy);
        const vx = c.x - hit.x;
        const vy = c.y - hit.y;
        const dist = Math.hypot(vx, vy);
        if (dist > reachPx || dist === 0) continue;
        const force = 1 - dist / reachPx;
        const push = power * tileLen * (0.18 + 0.5 * force * force) * (0.75 + Math.random() * 0.5);
        const turn = power * (Math.random() < 0.5 ? -1 : 1) * (10 + Math.random() * 30) * (0.3 + force);
        add.push({
          id: `knock:${keyOf(t)}:${shake.id}`,
          tileKey: keyOf(t),
          kind: 'knock',
          pos: p,
          dx: (vx / dist) * push,
          dy: (vy / dist) * push,
          turn,
          force,
          delay: Math.random() * 30,
          jolt: 0,
          ring: false,
        });
      }
      setFloats((fs) => {
        const next = { ...fs };
        const hitKey = keyOf(hitTile);
        const sliding = Object.values(next).find((f) => f.tileKey === hitKey && f.kind === 'in');
        if (sliding) next[sliding.id] = { ...sliding, jolt: shake.id };
        else
          next[`jolt:${hitKey}:${shake.id}`] = {
            id: `jolt:${hitKey}:${shake.id}`,
            tileKey: hitKey,
            kind: 'jolt',
            pos: hitPos,
            dx: 0,
            dy: 0,
            turn: 0,
            force: 0,
            delay: 0,
            jolt: 0,
            ring: true,
          };
        for (const f of add) {
          for (const k of Object.keys(next)) if (next[k]!.tileKey === f.tileKey) delete next[k];
          next[f.id] = f;
        }
        return next;
      });
    }, SLAM_LAND_MS);
    return () => clearTimeout(timer);
  }, [shake?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const moving = new Set(Object.values(floats).flatMap((f) => (f.tileKey ? [f.tileKey] : [])));
  const newestPos = newestTile ? positions.find((p) => line[p.index] === newestTile) : undefined;

  // ---- The name tag: beside the last tile, on its player's side, unless a tile or a spot is there ----
  const tag = useMemo(() => {
    if (!newestTile || !newestPos) return null;
    const name = names[newestTile.player] ?? '';
    const t = localBox(rectOf(newestPos));
    const blockers = [
      ...positions.filter((p) => line[p.index] !== newestTile).map((p) => localBox(rectOf(p))),
      ...ghostPositions.map((g) => localBox(rectOf(g.pos))),
    ];
    const tagW = Math.min(128, name.length * 7.2 + 18);
    const tagH = 18;
    const gap = 3;
    type Side = 'top' | 'bottom' | 'left' | 'right';
    const placeAt = (side: Side) => {
      const x0 = side === 'left' ? t.x0 - gap - tagW : side === 'right' ? t.x1 + gap : (t.x0 + t.x1) / 2 - tagW / 2;
      const y0 = side === 'top' ? t.y0 - gap - tagH : side === 'bottom' ? t.y1 + gap : (t.y0 + t.y1) / 2 - tagH / 2;
      const rb = { x0, y0, x1: x0 + tagW, y1: y0 + tagH };
      const inside = rb.x0 >= 0 && rb.y0 >= 0 && rb.x1 <= size.w && rb.y1 <= size.h;
      const hits = blockers.filter((bb) => overlaps(rb, bb)).length;
      return { x: x0, y: y0, cost: hits * 10 + (inside ? 0 : 5) };
    };
    const [sx, sy] = seatDirection(newestTile.player, me, players);
    const own: Side = sy > 0 ? 'bottom' : sy < 0 ? 'top' : sx > 0 ? 'right' : 'left';
    const opposite = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;
    const beside: Side[] = own === 'top' || own === 'bottom' ? ['left', 'right'] : ['top', 'bottom'];
    const best = [own, ...beside, opposite[own]].map(placeAt).reduce((a, c) => (c.cost < a.cost ? c : a));
    return { key: idOf(newestTile), name, x: best.x, y: best.y, w: tagW, h: tagH };
  }, [newestTile, newestPos, names, positions, ghostPositions, size.w, size.h, viewBox, me, players]); // eslint-disable-line react-hooks/exhaustive-deps

  const ghostLayer = (hot: boolean) => (
    <Svg width={size.w} height={size.h} viewBox={viewBox} style={StyleSheet.absoluteFill}>
      <G transform={portrait ? 'rotate(90)' : undefined}>
        {ghostPositions
          .filter(({ end }) => (hotEnd === end) === hot)
          .map(({ end, pos }) => (
            <G key={end} transform={`translate(${pos.cx} ${pos.cy}) rotate(${pos.rotate})`} onPress={() => onPickEnd(end)}>
              {/* A generous invisible target, easy to hit with a finger or a dragged tile. */}
              <Rect x={-1.1} y={-1.6} width={2.2} height={3.2} fill="transparent" />
              <TileFace top={pos.top} bottom={pos.bottom} />
              <Rect
                x={-0.55}
                y={-1.05}
                width={1.1}
                height={2.1}
                rx={0.16}
                fill={hot ? 'rgba(241,215,154,0.28)' : 'none'}
                stroke={C.brassHi}
                strokeWidth={hot ? 0.1 : 0.07}
                strokeDasharray={hot ? undefined : [0.18, 0.1]}
              />
            </G>
          ))}
      </G>
    </Svg>
  );

  return (
    <View ref={box} style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} onLayout={onLayout}>
      {line.length === 0 && ghosts.length === 0 && <Text style={styles.empty}>Waiting for the first tile…</Text>}
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: camX }, { translateY: camY }, { scale: camK }] }]} pointerEvents="box-none">
        <Svg width={size.w} height={size.h} viewBox={viewBox} style={StyleSheet.absoluteFill} pointerEvents="none">
          <G transform={portrait ? 'rotate(90)' : undefined}>
            {positions.map((p) => {
              const t = line[p.index]!;
              const key = keyOf(t);
              if (moving.has(key)) return null;
              return <Placed key={key} cx={p.cx} cy={p.cy} rotate={p.rotate} top={p.top} bottom={p.bottom} glide={glide} />;
            })}
          </G>
        </Svg>
        {newestTile && newestPos && !moving.has(keyOf(newestTile)) && <LastRing key={`ring:${idOf(newestTile)}`} spot={spotOf(newestPos)} />}
        {Object.values(floats).map((f) => {
          // A tile still on the line follows it if the line moves; one going home stays where it was.
          const now = f.tileKey ? positions.find((p) => keyOf(line[p.index]!) === f.tileKey) : undefined;
          return <FloatTile key={`float:${f.id}`} f={f} spot={spotOf(now ?? f.pos)} onDone={done} />;
        })}
        {ghostPositions.length > 0 && <Pulse>{ghostLayer(false)}</Pulse>}
        {hotEnd && ghostLayer(true)}
        {tag && <LastTag key={`tag:${tag.key}`} name={tag.name} x={tag.x} y={tag.y} w={tag.w} h={tag.h} />}
      </Animated.View>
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
  tag: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(20,12,6,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(241,215,154,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  tagText: { color: C.brassHi, fontSize: 11.5, fontWeight: '700' },
});
