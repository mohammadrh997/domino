import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { End, PlacedTile } from '@domino/engine';
import { boundsOf, layoutLine, type TilePosition } from './layout';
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

/** Where on screen a player sits, as a direction in board units. Play passes to the right. */
function seatDirection(player: number, me: number, players: number): [number, number] {
  const rel = (player - me + players) % players;
  const d = 10;
  if (players === 2) return rel === 0 ? [0, d] : [0, -d];
  return ([[0, d], [d, 0], [0, -d], [-d, 0]] as [number, number][])[rel]!;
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

export function Board({ line, ghosts, onPickEnd, hotEnd, me, players, names }: Props) {
  const [ref, size] = useSize<HTMLDivElement>();
  // The line runs along the board's long side: across on a wide screen, top to bottom on a phone
  // held upright (the whole layout is turned a quarter). Then a long middle line and one more line
  // each side is usually enough for a whole round.
  const portrait = size.h > size.w * 1.1;
  const aspect = portrait ? size.h / size.w : size.w / size.h;
  const halfWidth = Math.max(5, Math.min(10, Math.round(aspect * 6)));

  const positions = useMemo(() => layoutLine(line, halfWidth), [line, halfWidth]);

  const ghostPositions = useMemo(
    () =>
      ghosts.map((g) => {
        const extended = g.end === 'right' ? [...line, g.placed] : [g.placed, ...line];
        const index = g.end === 'right' ? line.length : 0;
        const pos = layoutLine(extended, halfWidth).find((p) => p.index === index)!;
        return { end: g.end, pos };
      }),
    [ghosts, line, halfWidth],
  );

  // Keep the zoom steady: show at least a row's width, grow only when the snake needs it.
  const viewBox = useMemo(() => {
    const b = boundsOf([...positions, ...ghostPositions.map((g) => g.pos)]);
    const pad = 1;
    let w = Math.max(2 * halfWidth + 4, b.x1 - b.x0 + 2 * pad);
    let h = Math.max(w / aspect, b.y1 - b.y0 + 2 * pad);
    w = Math.max(w, h * aspect);
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    // Turned a quarter (rotate(90) takes (x, y) to (-y, x)), the box turns with it.
    if (portrait) return `${-(cy + h / 2)} ${cx - w / 2} ${h} ${w}`;
    return `${cx - w / 2} ${cy - h / 2} ${w} ${h}`;
  }, [positions, ghostPositions, halfWidth, aspect, portrait]);
  const turn = portrait ? 'rotate(90)' : undefined;

  const newest = line.reduce((m, t) => Math.max(m, t.order), -1);
  const newestTile = line.find((t) => t.order === newest);

  // Put the name tag beside the last tile, on the side of the player who played it. Measured from
  // the tile's resting place (its outer group), not the sliding one.
  const lastRef = useRef<SVGGElement>(null);
  const [tag, setTag] = useState<LastTag | null>(null);
  useLayoutEffect(() => {
    const g = lastRef.current;
    const box = ref.current?.getBoundingClientRect();
    const ctm = g?.getScreenCTM();
    if (!g || !box || !ctm || !newestTile) {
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
    const [sx, sy] = seatDirection(newestTile.player, me, players);
    const gap = 3;
    const side = sy > 0 ? 'bottom' : sy < 0 ? 'top' : sx > 0 ? 'right' : 'left';
    const x = side === 'left' ? x0 - gap : side === 'right' ? x1 + gap : (x0 + x1) / 2;
    const y = side === 'top' ? y0 - gap : side === 'bottom' ? y1 + gap : (y0 + y1) / 2;
    const next: LastTag = { order: newest, name: names[newestTile.player] ?? '', x, y, side };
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
  });

  return (
    <div className="board" ref={ref}>
      {line.length === 0 && ghosts.length === 0 && <div className="board-empty">Waiting for the first tile…</div>}
      <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="board-svg">
        <g transform={turn}>
          {positions.map((p) => {
            const t = line[p.index]!;
            const isNew = t.order === newest;
            let style: CSSProperties | undefined;
            if (isNew) {
              // Slide in from the player's side. The tile's group may be rotated, so turn the
              // direction into the tile's own coordinates.
              const [sx, sy] = seatDirection(t.player, me, players);
              // On screen it comes from the player; undo the board's quarter turn.
              const [gx, gy] = portrait ? [sy, -sx] : [sx, sy];
              const [dx, dy] = p.rotate === -90 ? [-gy, gx] : [gx, gy];
              style = { '--dx': `${dx}px`, '--dy': `${dy}px` } as CSSProperties;
            }
            return (
              <g key={`${t.tile[0]}-${t.tile[1]}`} transform={transformOf(p)} ref={isNew ? lastRef : undefined}>
                <g className={isNew ? 'tile-new' : undefined} style={style}>
                  <TileFace top={p.top} bottom={p.bottom} />
                  {isNew && <rect x={-0.5} y={-1} width={1} height={2} rx={0.13} className="last-ring" />}
                </g>
              </g>
            );
          })}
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
