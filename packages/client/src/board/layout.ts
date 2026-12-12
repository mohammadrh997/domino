import type { PlacedTile } from '@domino/engine';

/**
 * Where a tile sits on the table, in board units (a tile is 1 × 2 units).
 * Drawn as a vertical tile (top/bottom pips) centred at (cx, cy), then rotated.
 */
export interface TilePosition {
  index: number; // index in the line
  cx: number;
  cy: number;
  /** 0 = vertical, -90 = horizontal (top pip ends up on the left). */
  rotate: 0 | -90;
  top: number;
  bottom: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function rectOf(p: TilePosition): Rect {
  const w = p.rotate === 0 ? 1 : 2;
  const h = p.rotate === 0 ? 2 : 1;
  return { x0: p.cx - w / 2, y0: p.cy - h / 2, x1: p.cx + w / 2, y1: p.cy + h / 2 };
}

const isDouble = (t: PlacedTile) => t.left === t.right;

/** Room (in units: one tile lying flat) left for the short side when the line shifts over. */
const SHIFT_ROOM = 2;

/**
 * How far the opening tile sits from the centre of the rows. It starts in the middle; when one
 * side of the line is about to reach the edge while the other side is short, the line shifts over
 * once, towards the empty side, so the long side can keep going straight across the board. The
 * short side keeps room for one more tile before it turns. Worked out from the order the tiles
 * were played in, so it never changes again that round.
 */
export function openerShift(line: readonly PlacedTile[], halfWidth: number): number {
  if (line.length === 0) return 0;
  const byOrder = [...line].sort((a, b) => a.order - b.order);
  const opener = byOrder[0]!;
  const openerIndex = line.indexOf(opener);
  const openerHalf = isDouble(opener) ? 0.5 : 1;
  // How far each side reaches from the opener's centre, along the first row.
  let reachLeft = openerHalf;
  let reachRight = openerHalf;
  for (const t of byOrder.slice(1)) {
    const length = isDouble(t) ? 1 : 2;
    if (line.indexOf(t) > openerIndex) reachRight += length;
    else reachLeft += length;
    // About to reach the edge (the next tile could turn): shift now, while it's still straight.
    if (reachRight > halfWidth - 2) return Math.min(0, -halfWidth + SHIFT_ROOM + reachLeft);
    if (reachLeft > halfWidth - 2) return Math.max(0, halfWidth - SHIFT_ROOM - reachRight);
  }
  return 0;
}

/**
 * Lay the line out as a snake. The opening tile sits in the centre (or shifted over, see
 * `openerShift`); the right arm runs right and turns downward at the edge, the left arm runs left
 * and turns upward.
 *
 * @param halfWidth how far (in units) a row may reach from the centre before turning.
 * @param shift where the opening tile sits; by default worked out from the line itself.
 */
export function layoutLine(
  line: readonly PlacedTile[],
  halfWidth: number,
  shift = openerShift(line, halfWidth),
): TilePosition[] {
  if (line.length === 0) return [];
  const openerIndex = line.reduce((best, t, i) => (t.order < line[best]!.order ? i : best), 0);
  const opener = line[openerIndex]!;
  const out: TilePosition[] = [];

  // Opening tile.
  if (isDouble(opener)) {
    out.push({ index: openerIndex, cx: shift, cy: 0, rotate: 0, top: opener.left, bottom: opener.right });
  } else {
    out.push({ index: openerIndex, cx: shift, cy: 0, rotate: -90, top: opener.left, bottom: opener.right });
  }
  const openerHalf = isDouble(opener) ? 0.5 : 1;

  // Right arm: tiles after the opener, outward. Near pip = placed.left.
  const right = line.slice(openerIndex + 1).map((t, k) => ({
    t,
    index: openerIndex + 1 + k,
    near: t.left,
    far: t.right,
  }));
  // Left arm: tiles before the opener, outward (reverse order). Near pip = placed.right.
  const left = line
    .slice(0, openerIndex)
    .map((t, k) => ({ t, index: k, near: t.right, far: t.left }))
    .reverse();

  out.push(...layoutArm(right, shift + openerHalf, 1, halfWidth));
  out.push(...layoutArm(left, shift - openerHalf, -1, halfWidth));
  return out;
}

interface ArmTile {
  t: PlacedTile;
  index: number;
  near: number;
  far: number;
}

/**
 * @param start x of the opener's outer edge on this side
 * @param side +1 for the right arm (turns down), -1 for the left arm (turns up)
 */
function layoutArm(tiles: ArmTile[], start: number, side: 1 | -1, halfWidth: number): TilePosition[] {
  const out: TilePosition[] = [];
  let cursor = start; // outer edge of the last tile, along the row
  let dir: 1 | -1 = side; // direction the current row runs
  let rowY = 0;
  let afterTurn = false;

  for (const { t, index, near, far } of tiles) {
    // A tile straight after a corner always lies flat, so it can't hit the corner tile.
    const crosswise = isDouble(t) && !afterTurn;
    const length = crosswise ? 1 : 2;

    if (dir * (cursor + dir * length) > halfWidth && !afterTurn) {
      // Corner: stand the tile up just past the row's end, sticking out away from the centre.
      const cx = cursor + dir * 0.5;
      const cy = rowY + side * 0.5;
      // Right arm goes down: near pip on top. Left arm goes up: near pip at the bottom.
      out.push({
        index,
        cx,
        cy,
        rotate: 0,
        top: side === 1 ? near : far,
        bottom: side === 1 ? far : near,
      });
      rowY += side * 2;
      dir = (-dir) as 1 | -1;
      // The next tile's first half sits right under (or over) the corner tile.
      cursor = cx - dir * 0.5;
      afterTurn = true;
      continue;
    }

    if (afterTurn && isDouble(t)) {
      // A double straight after a corner lies across the corner tile's end, centred on it (a T),
      // so both its halves meet the corner tile, not just one.
      const cx = cursor + dir * 0.5; // the corner tile's centre, along the row
      out.push({ index, cx, cy: rowY, rotate: -90, top: near, bottom: far });
      cursor = cx + dir;
      afterTurn = false;
      continue;
    }

    if (crosswise) {
      out.push({ index, cx: cursor + dir * 0.5, cy: rowY, rotate: 0, top: near, bottom: far });
    } else {
      // Horizontal: the near pip faces back along the row.
      const leftPip = dir === 1 ? near : far;
      const rightPip = dir === 1 ? far : near;
      out.push({ index, cx: cursor + dir, cy: rowY, rotate: -90, top: leftPip, bottom: rightPip });
    }
    cursor += dir * length;
    afterTurn = false;
  }
  return out;
}

export function boundsOf(positions: readonly TilePosition[]): Rect {
  if (positions.length === 0) return { x0: -1, y0: -1, x1: 1, y1: 1 };
  const rects = positions.map(rectOf);
  return {
    x0: Math.min(...rects.map((r) => r.x0)),
    y0: Math.min(...rects.map((r) => r.y0)),
    x1: Math.max(...rects.map((r) => r.x1)),
    y1: Math.max(...rects.map((r) => r.y1)),
  };
}

export function overlaps(a: Rect, b: Rect, eps = 1e-6): boolean {
  return a.x0 < b.x1 - eps && b.x0 < a.x1 - eps && a.y0 < b.y1 - eps && b.y0 < a.y1 - eps;
}
