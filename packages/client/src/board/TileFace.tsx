/** Pip spots for 0–6 on a unit square, as (x, y) in -1..1. */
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
const PIP_R = 0.085;

function Half({ value, cy }: { value: number; cy: number }) {
  return (
    <>
      {SPOTS[value]!.map(([x, y], i) => (
        <circle key={i} cx={x * SPREAD} cy={cy + y * SPREAD} r={PIP_R} className="pip" />
      ))}
    </>
  );
}

/**
 * A tile drawn upright, 1 × 2 units, centred on (0, 0). `top` is the upper half.
 * Rotate the parent group to lay it flat.
 */
export function TileFace({ top, bottom }: { top: number; bottom: number }) {
  return (
    <g>
      <rect x={-0.48} y={-0.98} width={0.96} height={1.96} rx={0.12} className="tile-body" />
      <line x1={-0.32} x2={0.32} y1={0} y2={0} className="tile-divider" />
      <Half value={top} cy={-0.5} />
      <Half value={bottom} cy={0.5} />
    </g>
  );
}

/** A face-down tile. */
export function TileBack() {
  return (
    <g>
      <rect x={-0.48} y={-0.98} width={0.96} height={1.96} rx={0.12} className="tile-back" />
      <rect x={-0.3} y={-0.8} width={0.6} height={1.6} rx={0.08} className="tile-back-inlay" />
    </g>
  );
}

/** A standalone upright tile, for the hand and summaries. */
export function TileSvg({
  top,
  bottom,
  className,
}: {
  top: number;
  bottom: number;
  className?: string;
}) {
  return (
    <svg viewBox="-0.52 -1.02 1.04 2.04" className={className} aria-label={`${top}-${bottom}`}>
      <TileFace top={top} bottom={bottom} />
    </svg>
  );
}
