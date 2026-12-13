import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { End, PlacedTile } from '@domino/engine';
import { boundsOf, layoutLine, openerShift, overlaps, rectOf, type Rect, type TilePosition } from './layout';
import { TileFace } from './TileFace';

export interface Ghost {
  end: End;
  placed: PlacedTile;
}

interface Props {
  line: readonly PlacedTile[];
  ghosts: Ghost[];
  onPickEnd: (end: End) => void;
  /** The end a dragged tile is hovering over. */
  hotEnd?: End | null;
  /** Your seat and the table size, so new tiles slide in from the player who played them. */
  me: number;
  players: number;
  /** Name per seat for the last tile's tag ("You" for yours). */
  names: string[];
  /**
   * A tile slammed down, this hard (0–1; a new id for each slam): the tiles right around it get
   * knocked, then slide back.
   */
  shake?: { id: number; power: number } | null;
}

/** A slammed tile hits the table this long after it starts sliding in. */
export const SLAM_LAND_MS = 420;

/**
 * The slammed tile (the newest, marked `tile-shake-hit`) knocks the tiles right around it: they're
 * pushed away from it, a bit twisted, and slide back into line. Tiles further off don't move.
 */
function scatterAround(root: SVGGElement, power: number) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const hitEl = root.querySelector<SVGGElement>('.tile-shake-hit');
  // Where a tile sits on screen: its centre is its own (0, 0), and it's 2 units long. (Measured from
  // its place, not its picture: the slammed tile may still be sliding in.)
  const at = (el: SVGGElement) => el.getScreenCTM();
  const hit = hitEl && at(hitEl);
  if (!hitEl || !hit) return;
  const tileLen = 2 * Math.hypot(hit.a, hit.b);
  /** Only tiles this close (centre to centre) get knocked. */
  const reach = tileLen * 3.2 * (0.6 + 0.4 * power);
  // The slammed tile itself comes down hard: a jolt as it hits.
  hitEl.animate(
    [{ transform: 'scale(1.12)' }, { transform: 'scale(0.94)', offset: 0.25 }, { transform: 'scale(1.02)', offset: 0.6 }, { transform: 'none' }],
    { duration: 260, easing: 'ease-out' },
  );
  for (const el of root.querySelectorAll<SVGGElement>('.tile-shake')) {
    if (el === hitEl) continue;
    const ctm = at(el);
    if (!ctm) continue;
    const vx = ctm.e - hit.e;
    const vy = ctm.f - hit.f;
    const dist = Math.hypot(vx, vy);
    if (dist > reach || dist === 0) continue;
    const force = 1 - dist / reach;
    // Pushed away from the slam, in screen pixels, turned into the tile's own drawing units.
    const push = power * tileLen * (0.18 + 0.5 * force * force) * (0.75 + Math.random() * 0.5);
    const sx = (vx / dist) * push;
    const sy = (vy / dist) * push;
    const m = ctm.inverse();
    const dx = m.a * sx + m.c * sy;
    const dy = m.b * sx + m.d * sy;
    const turn = power * (Math.random() < 0.5 ? -1 : 1) * (10 + Math.random() * 30) * (0.3 + force);
    // Knocked flying (they jump a little off the table, so a touch bigger), land scattered, lie there
    // a moment, then slide back into line.
    const flying = `translate(${dx * 0.85}px, ${dy * 0.85}px) rotate(${turn * 0.8}deg) scale(${1 + 0.1 * force})`;
    const landed = `translate(${dx}px, ${dy}px) rotate(${turn}deg)`;
    el.animate(
      [
        { transform: 'none', easing: 'cubic-bezier(0.1, 0.8, 0.3, 1)' },
        { transform: flying, offset: 0.07 },
        { transform: landed, offset: 0.14 },
        { transform: landed, offset: 0.5, easing: 'cubic-bezier(0.45, 0, 0.25, 1)' },
        { transform: 'none' },
      ],
      { duration: 1700, delay: Math.random() * 30 },
    );
  }
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry!.contentRect;
      if (r.width > 0 && r.height > 0) setSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

function transformOf(p: TilePosition) {
  return `translate(${p.cx} ${p.cy}) rotate(${p.rotate})`;
}

/** The same, as a style: a tile whose place changes (the line shifting over) glides there. */
function placeStyle(p: TilePosition): CSSProperties {
  return { transform: `translate(${p.cx}px, ${p.cy}px) rotate(${p.rotate}deg)` };
}

/** Where on screen a player sits, as a direction in board units. Play passes to the right. */
function seatDirection(player: number, me: number, players: number): [number, number] {
  const rel = (player - me + players) % players;
  const d = 10;
  if (players === 2) return rel === 0 ? [0, d] : [0, -d];
  return ([[0, d], [d, 0], [0, -d], [-d, 0]] as [number, number][])[rel]!;
}

const keyOf = (t: PlacedTile) => `${t.tile[0]}-${t.tile[1]}`;

/** A tile just taken off the line (stepping back through a round), sliding back to its player. */
interface Leaving {
  key: string;
  placed: PlacedTile;
  pos: TilePosition;
}

/** The last tile's name tag: who played it, on their side of the tile. */
interface LastTag {
  order: number;
  name: string;
  x: number;
  y: number;
  /** Which side of the tile it sits on, towards the player. */
  side: 'top' | 'bottom' | 'left' | 'right';
}

export function Board({ line, ghosts, onPickEnd, hotEnd, me, players, names, shake }: Props) {
  const [ref, size] = useSize<HTMLDivElement>();
  // A slam: once the tile lands, knock the tiles around it.
  useEffect(() => {
    if (!shake) return;
    const t = setTimeout(() => rootRef.current && scatterAround(rootRef.current, shake.power), SLAM_LAND_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shake?.id]);
  // The line runs along the board's long side: across on a wide screen, top to bottom on a phone
  // held upright (the whole layout is turned a quarter). Then a long middle line and one more line
  // each side is usually enough for a whole round.
  // On a phone held upright the other players sit over the board's left and right edges, so the
  // line runs top to bottom even when the board comes out nearly square (voice buttons, a short
  // browser window): across, it would run under them.
  const phoneUpright = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 560px)').matches;
  const portrait = size.h > size.w * (phoneUpright ? 0.75 : 1.1);
  const aspect = portrait ? size.h / size.w : size.w / size.h;
  // On a phone held upright the board is narrow, so the line turns sooner and the tiles are drawn
  // bigger (about 1.3 times what a 10-unit row would give).
  const halfWidth = portrait
    ? Math.max(5, Math.min(8, Math.round(aspect * 3.7)))
    : Math.max(5, Math.min(10, Math.round(aspect * 6)));

  const positions = useMemo(() => layoutLine(line, halfWidth), [line, halfWidth]);

  const ghostPositions = useMemo(
    () =>
      ghosts.map((g) => {
        const extended = g.end === 'right' ? [...line, g.placed] : [g.placed, ...line];
        const index = g.end === 'right' ? line.length : 0;
        // Where the line is now: if this tile shifts the line over, it shifts along with it.
        const pos = layoutLine(extended, halfWidth, openerShift(line, halfWidth)).find((p) => p.index === index)!;
        return { end: g.end, pos };
      }),
    [ghosts, line, halfWidth],
  );

  // Hold the table still. The zoom is set by how far the line (and the spots you can play on) has
  // reached from the first tile, and only ever zooms out. The view is centred on what's on the
  // table, so a line that grew more one way than the other doesn't leave the other side empty;
  // it slides over when the line grows. The furthest reach so far this round:
  const opener = line.find((t) => t.order === 0);
  const round = opener ? `${opener.tile[0]}|${opener.tile[1]}` : '';
  const reach = useRef({ x: 0, y: 0, round, halfWidth, box: { x0: 0, y0: 0, x1: 0, y1: 0 } });
  const prev = reach.current;
  // Where the view is centred and how wide it is (worked out below; empty before the first time).
  const placed = useRef({ x: 0, y: 0, w: 0 });
  // Only the tiles on the table move the view, not the spots a tile could go: those come and go
  // as you hover or pick a tile, and the table shouldn't shift for a tile that isn't played yet.
  // Unless a spot would be off the board: then the view makes room for it.
  const shownSoFar = placed.current;
  const ghostOff = ghostPositions.some(({ pos }) => {
    const r = rectOf(pos);
    const vw = shownSoFar.w;
    const vh = vw / aspect;
    return r.x0 < shownSoFar.x - vw / 2 || r.x1 > shownSoFar.x + vw / 2 || r.y0 < shownSoFar.y - vh / 2 || r.y1 > shownSoFar.y + vh / 2;
  });
  const b = boundsOf(ghostOff ? [...positions, ...ghostPositions.map((g) => g.pos)] : positions);
  // A new round (another first tile, or none yet) or a new screen size starts over. Stepping back
  // through a finished round keeps the zoom.
  const fresh = round !== prev.round || !round || halfWidth !== prev.halfWidth;
  reach.current = {
    x: Math.max(fresh ? 0 : prev.x, -b.x0, b.x1),
    y: Math.max(fresh ? 0 : prev.y, -b.y0, b.y1),
    round,
    halfWidth,
    // Everything that's been on the table this round: the view is centred on it. Only grows, so
    // spots coming and going between turns don't shift the view.
    box: fresh
      ? b
      : { x0: Math.min(prev.box.x0, b.x0), y0: Math.min(prev.box.y0, b.y0), x1: Math.max(prev.box.x1, b.x1), y1: Math.max(prev.box.y1, b.y1) },
  };
  const { x: reachX, y: reachY, box } = reach.current;
  const target = useMemo(() => {
    const pad = 1;
    let w = Math.max(2 * halfWidth + 4, 2 * (reachX + pad));
    const h = Math.max(w / aspect, 2 * (reachY + pad));
    w = Math.max(w, h * aspect);
    return w;
  }, [halfWidth, aspect, reachX, reachY]);

  // Where the view is centred. It stays put while the tiles are roughly in the middle, and only
  // slides over (to the middle of what's on the table) once they're off by more than 8% of the
  // board (2 or 3 times a round, instead of after nearly every tile), would
  // come too close to the edge, or the view zooms out anyway. The zoom always covers the reach
  // either way from the first tile, so the tiles always fit around their own middle.
  const middle = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  {
    const was = placed.current;
    const vw = target;
    const vh = target / aspect;
    const edge = 0.5; // keep this much felt between the tiles and the rim
    const offCentre = Math.abs(middle.x - was.x) > vw * 0.08 || Math.abs(middle.y - was.y) > vh * 0.08;
    const tooClose =
      box.x0 < was.x - vw / 2 + edge || box.x1 > was.x + vw / 2 - edge || box.y0 < was.y - vh / 2 + edge || box.y1 > was.y + vh / 2 - edge;
    if (fresh || was.w !== target || offCentre || tooClose) placed.current = { ...middle, w: target };
  }
  const centre = placed.current;

  // Zooming out glides instead of jumping. A new screen size or a new round just snaps.
  // Zooming out and sliding over glide instead of jumping. A new screen size or a new round just snaps.
  const aim = useMemo(() => ({ w: target, x: centre.x, y: centre.y }), [target, centre.x, centre.y]);
  const [shownView, setShownView] = useState(aim);
  const shown = useRef(aim);
  shown.current = shownView;
  const shape = `${halfWidth}:${aspect}:${line.length === 0}`;
  const lastShape = useRef(shape);
  useEffect(() => {
    const from = shown.current;
    const snap = lastShape.current !== shape || matchMedia('(prefers-reduced-motion: reduce)').matches;
    lastShape.current = shape;
    if (from.w === aim.w && from.x === aim.x && from.y === aim.y) return;
    if (snap) {
      setShownView(aim);
      return;
    }
    let frame = 0;
    const begin = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - begin) / 450);
      const k = 1 - (1 - t) ** 3;
      setShownView({ w: from.w + (aim.w - from.w) * k, x: from.x + (aim.x - from.x) * k, y: from.y + (aim.y - from.y) * k });
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [aim, shape]);

  // On the render where the shape changes, use the new view straight away (no frame of the old one).
  const shapeChanged = lastShape.current !== shape;
  const { w, x: cx, y: cy } = shapeChanged ? aim : shownView;
  const h = w / aspect;
  // Turned a quarter (rotate(90) takes (x, y) to (-y, x)), the box turns with it.
  const viewBox = portrait ? `${-cy - h / 2} ${cx - w / 2} ${h} ${w}` : `${cx - w / 2} ${cy - h / 2} ${w} ${h}`;
  const turn = portrait ? 'rotate(90)' : undefined;

  // What changed since the last line: one tile gone (and nothing else) means a step back.
  // Compared by content: an unrelated update brings a fresh copy of the same line.
  const sig = line.map((t) => `${keyOf(t)}@${t.order}`).join(',');
  const [seen, setSeen] = useState<{ sig: string; line: readonly PlacedTile[]; leaving: Leaving | null; back: boolean }>(
    () => ({ sig, line, leaving: null, back: false }),
  );
  if (seen.sig !== sig) {
    const was = seen.line;
    const here = new Set(line.map(keyOf));
    const gone = was.filter((t) => !here.has(keyOf(t)));
    const back = line.length === was.length - 1 && gone.length === 1;
    const pos = back ? layoutLine(was, halfWidth).find((p) => was[p.index] === gone[0]) : undefined;
    setSeen({
      sig,
      line,
      back,
      leaving: pos ? { key: `${keyOf(gone[0]!)}:${sig}`, placed: gone[0]!, pos } : null,
    });
  }

  /** Where a tile comes in from (or goes back to): its player's side, in the tile's own turned frame. */
  const slideFrom = (t: PlacedTile, p: TilePosition): CSSProperties => {
    const [sx, sy] = seatDirection(t.player, me, players);
    // On screen it's the player's side; undo the board's quarter turn.
    const [gx, gy] = portrait ? [sy, -sx] : [sx, sy];
    const [dx, dy] = p.rotate === -90 ? [-gy, gx] : [gx, gy];
    return { '--dx': `${dx}px`, '--dy': `${dy}px` } as CSSProperties;
  };

  const newest = line.reduce((m, t) => Math.max(m, t.order), -1);
  const newestTile = line.find((t) => t.order === newest);

  // Put the name tag beside the last tile, on the side of the player who played it, unless a tile
  // or a spot you can play on is there: then the next free side (it must never hide a tile).
  // Measured from the tile's resting place (its outer group), not the sliding one. Measuring makes
  // the browser work out the layout there and then, so only when the tiles, the play spots, the
  // size or the view changed (not on every update, like someone starting to talk).
  const lastRef = useRef<SVGGElement>(null);
  const rootRef = useRef<SVGGElement>(null);
  const [tag, setTag] = useState<LastTag | null>(null);
  useLayoutEffect(() => {
    const g = lastRef.current;
    const box = ref.current?.getBoundingClientRect();
    const ctm = g?.getScreenCTM();
    const rootCtm = rootRef.current?.getScreenCTM();
    if (!g || !box || !ctm || !rootCtm || !newestTile) {
      setTag((prev) => (prev ? null : prev));
      return;
    }
    const corners = [
      [-0.5, -1],
      [0.5, -1],
      [0.5, 1],
      [-0.5, 1],
    ].map(([x, y]) => new DOMPoint(x, y).matrixTransform(ctm));
    const xs = corners.map((c) => c.x - box.left);
    const ys = corners.map((c) => c.y - box.top);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    // Every other tile and every spot you can play on, on screen.
    const onScreen = (r: Rect): Rect => {
      const pts = [
        [r.x0, r.y0],
        [r.x1, r.y0],
        [r.x1, r.y1],
        [r.x0, r.y1],
      ].map(([x, y]) => new DOMPoint(x, y).matrixTransform(rootCtm));
      const px = pts.map((q) => q.x - box.left);
      const py = pts.map((q) => q.y - box.top);
      return { x0: Math.min(...px), y0: Math.min(...py), x1: Math.max(...px), y1: Math.max(...py) };
    };
    const blockers = [
      ...positions.filter((p) => line[p.index] !== newestTile).map((p) => onScreen(rectOf(p))),
      ...ghostPositions.map((gp) => onScreen(rectOf(gp.pos))),
    ];

    const name = names[newestTile.player] ?? '';
    // About the size the tag will take (0.72rem bold, with its padding and border).
    const tagW = Math.min(128, name.length * 7.2 + 18);
    const tagH = 18;
    const gap = 3;
    const placeAt = (side: LastTag['side']) => {
      const x = side === 'left' ? x0 - gap : side === 'right' ? x1 + gap : (x0 + x1) / 2;
      const y = side === 'top' ? y0 - gap : side === 'bottom' ? y1 + gap : (y0 + y1) / 2;
      const rx0 = side === 'left' ? x - tagW : side === 'right' ? x : x - tagW / 2;
      const ry0 = side === 'top' ? y - tagH : side === 'bottom' ? y : y - tagH / 2;
      const r = { x0: rx0, y0: ry0, x1: rx0 + tagW, y1: ry0 + tagH };
      const inside = r.x0 >= 0 && r.y0 >= 0 && r.x1 <= box.width && r.y1 <= box.height;
      const hits = blockers.filter((b) => overlaps(r, b)).length;
      return { x, y, side, cost: hits * 10 + (inside ? 0 : 5) };
    };
    // The player's own side first, then the sides beside it, then the far side.
    const [sx, sy] = seatDirection(newestTile.player, me, players);
    const own: LastTag['side'] = sy > 0 ? 'bottom' : sy < 0 ? 'top' : sx > 0 ? 'right' : 'left';
    const opposite = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;
    const beside = own === 'top' || own === 'bottom' ? (['left', 'right'] as const) : (['top', 'bottom'] as const);
    const order: LastTag['side'][] = [own, ...beside, opposite[own]];
    const best = order.map(placeAt).reduce((a, b) => (b.cost < a.cost ? b : a));
    const next: LastTag = { order: newest, name, x: best.x, y: best.y, side: best.side };
    // Only when something moved: a new object every render would render again, forever.
    setTag((prev) =>
      prev &&
      prev.order === next.order &&
      prev.name === next.name &&
      prev.side === next.side &&
      Math.abs(prev.x - next.x) < 0.5 &&
      Math.abs(prev.y - next.y) < 0.5
        ? prev
        : next,
    );
  }, [
    newest,
    newestTile?.player,
    names[newestTile?.player ?? -1],
    size.w,
    size.h,
    viewBox,
    me,
    players,
    positions,
    ghostPositions,
  ]);

  return (
    <div className="board" ref={ref}>
      {line.length === 0 && ghosts.length === 0 && <div className="board-empty">Waiting for the first tile…</div>}
      <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="board-svg">
        <g transform={turn} ref={rootRef}>
          {positions.map((p) => {
            const t = line[p.index]!;
            const isNew = t.order === newest;
            // The newest tile slides in from its player, unless we just stepped back to it: then it
            // was already there, and only its ring and name tag say it's now the last one.
            const slide = isNew && !(seen.back && seen.sig === sig);
            return (
              <g key={keyOf(t)} className={shapeChanged ? undefined : 'tile-place'} style={placeStyle(p)} ref={isNew ? lastRef : undefined}>
                <g className={`tile-shake ${isNew ? 'tile-shake-hit' : ''}`}>
                  <g className={slide ? 'tile-new' : undefined} style={slide ? slideFrom(t, p) : undefined}>
                    <TileFace top={p.top} bottom={p.bottom} />
                    {isNew && <rect x={-0.5} y={-1} width={1} height={2} rx={0.13} className="last-ring" />}
                  </g>
                </g>
              </g>
            );
          })}
          {seen.leaving && seen.sig === sig && (
            <g key={seen.leaving.key} transform={transformOf(seen.leaving.pos)} aria-hidden>
              <g className="tile-leave" style={slideFrom(seen.leaving.placed, seen.leaving.pos)}>
                <TileFace top={seen.leaving.pos.top} bottom={seen.leaving.pos.bottom} />
              </g>
            </g>
          )}
        </g>
      </svg>
      {/* The spots a tile can go pulse, so they get their own layer without the board's shadow:
          otherwise every frame of the pulse would redraw the shadow of the whole board. */}
      <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="board-svg board-ghosts">
        <g transform={turn}>
          {ghostPositions.map(({ end, pos }) => (
            <g
              key={end}
              transform={transformOf(pos)}
              className={`ghost ${hotEnd === end ? 'ghost-hot' : ''}`}
              data-end={end}
              onClick={() => onPickEnd(end)}
              role="button"
              aria-label={`Play on the ${end} end`}
            >
              {/* A generous invisible target, easy to hit with a finger or a dragged tile. */}
              <rect x={-1.1} y={-1.6} width={2.2} height={3.2} className="ghost-hit" />
              <TileFace top={pos.top} bottom={pos.bottom} />
              <rect x={-0.55} y={-1.05} width={1.1} height={2.1} rx={0.16} className="ghost-ring" />
            </g>
          ))}
        </g>
      </svg>
      {tag && (
        <span key={tag.order} className={`last-tag last-tag-${tag.side}`} style={{ left: tag.x, top: tag.y }} dir="auto">
          {tag.name}
        </span>
      )}
    </div>
  );
}
