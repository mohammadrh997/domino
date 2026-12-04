import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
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
  const d = 7;
  if (players === 2) return rel === 0 ? [0, d] : [0, -d];
  return ([[0, d], [d, 0], [0, -d], [-d, 0]] as [number, number][])[rel]!;
}

export function Board({ line, ghosts, onPickEnd, hotEnd, me, players }: Props) {
  const [ref, size] = useSize<HTMLDivElement>();
  const aspect = size.w / size.h;
  const halfWidth = Math.max(3, Math.min(9, Math.floor(aspect * 3.4)));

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
    return `${cx - w / 2} ${cy - h / 2} ${w} ${h}`;
  }, [positions, ghostPositions, halfWidth, aspect]);

  const newest = line.reduce((m, t) => Math.max(m, t.order), -1);

  return (
    <div className="board" ref={ref}>
      {line.length === 0 && ghosts.length === 0 && <div className="board-empty">Waiting for the first tile…</div>}
      <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="board-svg">
        {positions.map((p) => {
          const t = line[p.index]!;
          const isNew = t.order === newest;
          let style: CSSProperties | undefined;
          if (isNew) {
            // Slide in from the player's side. The tile's group may be rotated, so turn the
            // direction into the tile's own coordinates.
            const [gx, gy] = seatDirection(t.player, me, players);
            const [dx, dy] = p.rotate === -90 ? [-gy, gx] : [gx, gy];
            style = { '--dx': `${dx}px`, '--dy': `${dy}px` } as CSSProperties;
          }
          return (
            <g key={`${t.tile[0]}-${t.tile[1]}`} transform={transformOf(p)}>
              <g className={isNew ? 'tile-new' : undefined} style={style}>
                <TileFace top={p.top} bottom={p.bottom} />
                {isNew && <rect x={-0.5} y={-1} width={1} height={2} rx={0.13} className="last-ring" />}
              </g>
            </g>
          );
        })}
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
      </svg>
    </div>
  );
}
