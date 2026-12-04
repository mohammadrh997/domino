import { useEffect, useMemo, useRef, useState } from 'react';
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

export function Board({ line, ghosts, onPickEnd }: Props) {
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
          return (
            <g key={`${t.tile[0]}-${t.tile[1]}`} transform={transformOf(p)}>
              <g className={t.order === newest ? 'tile-new' : undefined}>
                <TileFace top={p.top} bottom={p.bottom} />
              </g>
            </g>
          );
        })}
        {ghostPositions.map(({ end, pos }) => (
          <g
            key={end}
            transform={transformOf(pos)}
            className="ghost"
            onClick={() => onPickEnd(end)}
            role="button"
            aria-label={`Play on the ${end} end`}
          >
            <TileFace top={pos.top} bottom={pos.bottom} />
            <rect x={-0.55} y={-1.05} width={1.1} height={2.1} rx={0.16} className="ghost-ring" />
          </g>
        ))}
      </svg>
    </div>
  );
}
