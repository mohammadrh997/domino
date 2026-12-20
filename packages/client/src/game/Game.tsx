import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import {
  handPips,
  openEnds,
  otherPip,
  REACTIONS,
  replayFrame,
  replayLength,
  sameTile,
  tileKey,
  type Action,
  type End,
  type Tile,
} from '@domino/engine';
import { Board, SLAM_LAND_MS, type Ghost } from '../board/Board';
import { TileBack, TileFace, TileSvg } from '../board/TileFace';
import { sfx, wakeSound } from '../sound';
import type { GameController, SeatVoiceUi } from './controller';
import { RoundCard, ScoreSheet } from './RoundOverlay';
import { COUNT_MS, REVEAL_PAUSE_MS, useGameSounds, useMuted } from './useGameSounds';
import { HostMenu } from './HostMenu';
import { PeekAsk, PeekEye, PeekMenu, PeekStatus } from './Peek';
import { useLite } from '../lite';
import { SeatMic, VoiceButtons } from './VoiceButtons';

/** A tile being dragged. Where the finger is lives in a ref, so moving doesn't redraw the screen. */
interface Drag {
  key: string;
  tile: Tile;
  hot: End | null;
  /** Over your own hand: the spot the tile would be moved to (its index once moved). */
  insertAt: number | null;
}

/** The hand as it was when a drag began. The slots don't move during the drag, so this stays true. */
interface HandSnapshot {
  box: DOMRect;
  keys: string[];
  /** Middle of each slot, left to right. */
  centers: number[];
  cy: number;
}

function snapshotHand(): HandSnapshot | null {
  const hand = document.querySelector('.hand');
  if (!hand) return null;
  const els = [...hand.querySelectorAll<HTMLElement>('[data-tile]')];
  const rects = els.map((el) => el.getBoundingClientRect());
  const box = hand.getBoundingClientRect();
  return {
    box,
    keys: els.map((el) => el.dataset.tile!),
    centers: rects.map((r) => r.left + r.width / 2),
    cy: rects[0] ? rects[0].top + rects[0].height / 2 : box.top + box.height / 2,
  };
}

/** If the point is over your hand, the index the dragged tile would take there. */
function handSlot(snap: HandSnapshot, x: number, y: number, draggedKey: string): number | null {
  const b = snap.box;
  if (y < b.top - 30 || y > b.bottom + 10 || x < b.left - 10 || x > b.right + 10) return null;
  let index = 0;
  snap.keys.forEach((k, i) => {
    if (k !== draggedKey && x > snap.centers[i]!) index++;
  });
  return index;
}

/**
 * While a tile is dragged from slot `from` towards slot `to`, the tiles in between slide one slot
 * over to make room. Returns how far (px) the tile in slot `i` slides.
 */
function shiftFor(snap: HandSnapshot, i: number, from: number, to: number): number {
  const c = snap.centers;
  if (to > from && i > from && i <= to) return c[i - 1]! - c[i]!;
  if (to < from && i >= to && i < from) return c[i + 1]! - c[i]!;
  return 0;
}

/** Which board end (if any) is under a screen point. */
function endAt(x: number, y: number): End | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const g = el.closest('[data-end]');
    if (g) return g.getAttribute('data-end') as End;
  }
  return null;
}

function overBoard(x: number, y: number): boolean {
  return document.elementsFromPoint(x, y).some((el) => el.closest('.board-wrap'));
}

/** The board end whose glowing spot is closest to a screen point. */
function nearestEnd(x: number, y: number): End | null {
  let best: End | null = null;
  let bestD = Infinity;
  for (const el of document.querySelectorAll('.board-wrap [data-end]')) {
    const r = el.getBoundingClientRect();
    const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
    if (d < bestD) {
      bestD = d;
      best = el.getAttribute('data-end') as End;
    }
  }
  return best;
}

/** Where a dragged tile would go: the spot under it, or the closest one while over the board. */
/**
 * Did the drag end with a quick flick down? Then how hard (full, or a bit less for a slower flick),
 * else 0. The flick starts at the highest point of the last moment of the drag.
 */
function slamPower(trail: readonly { t: number; y: number }[], y: number, t: number): number {
  let top: { t: number; y: number } | null = null;
  for (const s of trail) if (!top || s.y <= top.y) top = s;
  if (!top) return 0;
  const drop = y - top.y;
  const ms = t - top.t;
  if (drop < SLAM_DROP_PX || ms <= 0 || ms > SLAM_DROP_MS) return 0;
  const speed = drop / ms;
  if (speed < SLAM_SPEED) return 0;
  return speed >= SLAM_FULL_SPEED ? 1 : SLAM_SOFT;
}

function dropTarget(x: number, y: number): End | null {
  return endAt(x, y) ?? (overBoard(x, y) ? nearestEnd(x, y) : null);
}

/** A tile let go in the wrong place, sliding back into the hand. */
interface SnapBack {
  key: string;
  tile: Tile;
  x: number;
  y: number;
  dx: number;
  dy: number;
  id: number;
}

/** Dealing: one tile to each seat in turn, this far apart (matches the CSS). */
const DEAL_STEP_MS = 30;
const DEAL_ANIM_MS = DEAL_STEP_MS * 4 * 8 + 500;

const DRAG_START_PX = 18;
/** Once a held tile has started turning, the finger can wander this far and it keeps turning. */
const HELD_DRAG_PX = 40;
/** Lifted over your hand, the finger counts as resting (and the tile turns) within this. */
const STILL_PX = 10;
/** Hold a tile in your hand this long (without moving it) and it turns end over end... */
const HOLD_FLIP_MS = 450;
/** ...and again this often, for as long as you keep holding it. */
const HOLD_REFLIP_MS = 600;
/**
 * A slam: end the drag with a quick flick down onto the board, like banging the tile on the table.
 * The last stretch goes down at least this far...
 */
const SLAM_DROP_PX = 30;
/** ...in at most this long (aiming, nudging the tile back down, is slower)... */
const SLAM_DROP_MS = 250;
/** ...and at least this fast, in screen pixels per millisecond. */
const SLAM_SPEED = 0.35;
/** A flick this fast (or faster) slams at full strength; slower ones only a little less. */
const SLAM_FULL_SPEED = 1;
const SLAM_SOFT = 0.8;
/** How far back the drag is remembered, to find where the flick down started. */
const SLAM_TRAIL_MS = 300;
/** How long the mouse rests on a tile before its spot on the board shows. */
const HOVER_DELAY_MS = 120;
/** A real mouse (phones can fake hovering after a tap: no previews there). */
const HAS_MOUSE = () => typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches;

type SeatPos = 'top' | 'left' | 'right';

export function Game({ c }: { c: GameController }) {
  const { view, names } = c;
  const me = view.you;
  const players = view.handCounts.length;
  const teams = view.mode === 'block4';
  const [selected, setSelected] = useState<string | null>(null);
  /**
   * With a mouse, the tile under the pointer: its spot on the board shows before you click, like
   * holding a tile does on a phone. Shown after a moment, so sweeping across the hand doesn't flash.
   */
  const [hovered, setHovered] = useState<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  function onHoverTile(e: RPointerEvent<HTMLButtonElement>, key: string | null) {
    clearTimeout(hoverTimer.current);
    if (key === null) return setHovered(null);
    if (e.pointerType !== 'mouse' || !HAS_MOUSE()) return;
    hoverTimer.current = setTimeout(() => setHovered(key), HOVER_DELAY_MS);
  }
  // Watching: the table is seen from seat 0's side, and nothing is yours to play.
  const watching = view.spectating;
  const myTurn = !watching && view.phase === 'playing' && view.current === me;
  const turnKey = `${view.round}:${view.line.length}:${view.current}:${view.phase}`;

  // A tile slammed down: the tiles around it rattle. Only when a player does it (a fast flick onto
  // the board), never on its own.
  const [shake, setShake] = useState<{ id: number; power: number } | null>(null);
  const lastSlam = useRef(0);
  function slamTable(power = 1) {
    const now = Date.now();
    if (now - lastSlam.current < 400) return; // the same slam seen twice
    lastSlam.current = now;
    setShake((s) => ({ id: (s?.id ?? 0) + 1, power }));
    setTimeout(() => sfx.slam(), SLAM_LAND_MS);
  }
  useEffect(() => {
    if (c.slam) slamTable(c.slam.power);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.slam?.id]);

  const [drag, setDrag] = useState<Drag | null>(null);
  /** Where the dragged tile has been lately: to tell a flick down (a slam) from a gentle drop. */
  const trail = useRef<{ t: number; y: number }[]>([]);
  const press = useRef<{ key: string; tile: Tile; x: number; y: number; dragging: boolean; held?: boolean } | null>(
    null,
  );
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // iPhone and iPad: a finger resting on a tile starts Safari's own long press (the drag-and-drop
  // lift, the magnifier), which cancels the touch before the tile can turn. Stopping the touch's
  // default keeps it ours; the pointer events that tap, drag and turn the tile still arrive.
  const handRef = useRef<HTMLDivElement>(null);
  const watchingRef = useRef(watching);
  watchingRef.current = watching;
  useEffect(() => {
    const el = handRef.current;
    if (!el) return;
    const onStart = (e: TouchEvent) => {
      if (!watchingRef.current && (e.target as Element | null)?.closest('.hand-tile')) e.preventDefault();
    };
    el.addEventListener('touchstart', onStart, { passive: false });
    return () => el.removeEventListener('touchstart', onStart);
  }, []);
  /** Where the finger last came to rest while a lifted tile is over your hand. */
  const stillAt = useRef({ x: 0, y: 0 });
  // The finger's position and the floating tile are handled outside React: a move is one style change.
  const pointer = useRef({ x: 0, y: 0 });
  const dragEl = useRef<HTMLDivElement | null>(null);
  const frame = useRef(0);
  const slots = useRef<HandSnapshot | null>(null);
  // Just dropped a tile into a new spot: the hand jumps to the new order without sliding again.
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (!settling) return;
    const id = requestAnimationFrame(() => setSettling(false));
    return () => cancelAnimationFrame(id);
  }, [settling]);
  const [muted, setMuted] = useMuted();
  const [lite, setLite] = useLite();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [snap, setSnap] = useState<SnapBack | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The reaction menu closes on a tap anywhere else, or Escape.
  useEffect(() => {
    if (!paletteOpen) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (!el?.closest('.react-palette, .react-btn')) setPaletteOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPaletteOpen(false);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [paletteOpen]);

  // Quick reactions: the newest one per seat floats up for a moment.
  const [bubbles, setBubbles] = useState<Record<number, { text: string; id: number }>>({});
  useEffect(() => {
    const r = c.reaction;
    if (!r) return;
    setBubbles((b) => ({ ...b, [r.seat]: { text: r.text, id: r.id } }));
    sfx.count();
    const t = setTimeout(
      () =>
        setBubbles((b) => {
          if (b[r.seat]?.id !== r.id) return b;
          const next = { ...b };
          delete next[r.seat];
          return next;
        }),
      2600,
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.reaction?.id]);

  // A fresh round: tiles are dealt out to every seat.
  const [dealing, setDealing] = useState(false);
  const fresh = view.phase === 'playing' && view.line.length === 0;
  useEffect(() => {
    if (!fresh) return;
    setDealing(true);
    let n = 0;
    const ticks = setInterval(() => {
      sfx.deal();
      if (++n >= 9) clearInterval(ticks);
    }, DEAL_STEP_MS * 3);
    const t = setTimeout(() => setDealing(false), DEAL_ANIM_MS);
    return () => {
      clearTimeout(t);
      clearInterval(ticks);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.round, fresh]);
  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSheetOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheetOpen]);
  const roundOver = view.phase !== 'playing' && view.roundResult !== null;
  useGameSounds(view, c.turnRemainingMs, c.timerSeconds);

  // Between rounds the finished round can be wound back a turn at a time. `table` is what the seats,
  // the board and the hands show: the round as it stood then, or (normally) the real view.
  const replaySteps = roundOver && view.replay ? replayLength(view.replay.actions) : 0;
  const replayStep = roundOver && view.replay && c.replay?.step != null ? Math.min(c.replay.step, replaySteps) : null;
  const replayed = useMemo(
    () => (replayStep === null || !view.replay ? null : replayFrame(view, view.replay, replayStep)),
    [view, replayStep],
  );
  const table = replayed?.view ?? view;
  const stepTo = c.replay?.onStep;
  const goStep = (n: number) => stepTo?.(n >= replaySteps ? null : Math.max(0, n));
  const shownStep = replayStep ?? replaySteps;
  // The turn that led to what's shown: the last one of the round when nothing is wound back.
  const stepAction = replayed ? replayed.action : roundOver ? (view.replay?.actions.at(-1) ?? null) : null;
  // Arrow keys step too, for whoever holds the buttons.
  useEffect(() => {
    if (!roundOver || !stepTo || replaySteps === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.closest('input, textarea')) return;
      if (e.key === 'ArrowLeft' && shownStep > 0) goStep(shownStep - 1);
      if (e.key === 'ArrowRight' && shownStep < replaySteps) goStep(shownStep + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // End of a round: hands flip up, pips count up, then the lowest hand is marked and the result shows.
  const [counted, setCounted] = useState(false);
  useEffect(() => {
    setCounted(false);
    if (!roundOver) return;
    const t = setTimeout(() => setCounted(true), REVEAL_PAUSE_MS + COUNT_MS + 100);
    return () => clearTimeout(t);
  }, [roundOver, view.round]);
  const marked = useMemo(() => {
    const r = view.roundResult;
    if (!roundOver || !r) return new Set<number>();
    if (r.winner !== null) return new Set([r.winner]);
    // A tie: mark every hand that shares the lowest count.
    const low = Math.min(...r.pips);
    return new Set(r.pips.flatMap((p, i) => (p === low ? [i] : [])));
  }, [roundOver, view.roundResult]);

  // Who just passed: a little "Pass" bubble by their seat for a moment.
  const [passed, setPassed] = useState<{ seat: number; id: number } | null>(null);
  const prevView = useRef(view);
  useEffect(() => {
    const p = prevView.current;
    prevView.current = view;
    if (p === view || p.round !== view.round || p.phase !== 'playing') return;
    const played = view.line.length > p.line.length;
    const drew = view.boneyardCount < p.boneyardCount;
    if (!played && !drew && p.current !== view.current) {
      const id = Date.now();
      setPassed({ seat: p.current, id });
      const t = setTimeout(() => setPassed((cur) => (cur?.id === id ? null : cur)), 1800);
      return () => clearTimeout(t);
    }
  }, [view]);

  // Stepping onto a pass in the replay shows the same bubble.
  useEffect(() => {
    if (replayed?.action?.type !== 'pass') return;
    const id = Date.now();
    setPassed({ seat: replayed.action.player, id });
    const t = setTimeout(() => setPassed((cur) => (cur?.id === id ? null : cur)), 1800);
    return () => clearTimeout(t);
  }, [replayed]);

  // A new round (or a tile leaving your hand under your finger) ends any drag.
  const handKeys = view.hand.map(tileKey).sort().join(',');
  useEffect(() => {
    if (!press.current) return;
    endDrag();
  }, [view.round, handKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the turn moves on, drop a tapped selection. A drag carries on: others playing doesn't
  // interrupt rearranging, and if it just became your turn the glowing spots appear under it.
  useEffect(() => {
    const p = press.current;
    if (p?.dragging) {
      setSelected(myTurn && movesFor(p.tile).length > 0 ? p.key : null);
      setDrag((d) => d && { ...d, hot: null });
      return;
    }
    setSelected(null);
  }, [turnKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const sideNames = teams
    ? watching
      ? [`${names[0]} & ${names[2]}`, `${names[1]} & ${names[3]}`]
      : ['Us', 'Them']
    : [names[0]!, names[1]!];
  // In 4p "Us" is always your team.
  const sideLabel = (side: number) =>
    teams && !watching ? (side === view.yourTeam ? 'Us' : 'Them') : sideNames[side]!;

  // Your hand starts sorted; drag a tile within it to put it where you like. New tiles go on the end.
  const [order, setOrder] = useState<string[]>([]);
  useEffect(() => setOrder([]), [view.round]);
  // Tiles you turned end over end (just on your screen), and the one turning right now.
  const [flipped, setFlipped] = useState<Set<string>>(() => new Set());
  const [flipping, setFlipping] = useState<{ key: string; id: number } | null>(null);
  useEffect(() => setFlipped(new Set()), [view.round]);
  /** A tile the way you hold it: its ends swapped if you turned it. */
  const held = (t: Tile): Tile => (flipped.has(tileKey(t)) ? [t[1], t[0]] : t);
  const hand = useMemo(() => {
    const sorted = table.hand.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const byKey = new Map(sorted.map((t) => [tileKey(t), t]));
    const kept = order.filter((k) => byKey.has(k));
    const rest = sorted.map(tileKey).filter((k) => !kept.includes(k));
    return [...kept, ...rest].map((k) => byKey.get(k)!);
  }, [table.hand, order]);
  const movesFor = (t: Tile) => view.legalMoves.filter((m) => sameTile(m.tile, t));

  const ghosts: Ghost[] = useMemo(() => {
    const shown = selected ?? hovered;
    if (!shown || !myTurn) return [];
    const t = hand.find((h) => tileKey(h) === shown);
    const ends = openEnds(view.line);
    if (!t) return [];
    if (!ends) {
      // First tile of the round: it goes in the middle.
      if (movesFor(t).length === 0) return [];
      return [{ end: 'right' as End, placed: { tile: t, left: t[0], right: t[1], player: me, order: 0 } }];
    }
    return view.legalMoves
      .filter((m) => sameTile(m.tile, t))
      .map((m) => {
        const pip = m.end === 'left' ? ends.left : ends.right;
        const other = otherPip(t, pip);
        const order = view.line.length;
        return {
          end: m.end,
          placed:
            m.end === 'left'
              ? { tile: t, left: other, right: pip, player: me, order }
              : { tile: t, left: pip, right: other, player: me, order },
        };
      });
  }, [selected, hovered, myTurn, view.line, view.legalMoves, hand, me]);

  function onTapTile(t: Tile) {
    if (!myTurn) return;
    const moves = movesFor(t);
    if (moves.length === 0) return;
    if (moves.length === 1) {
      c.act({ type: 'play', player: me, tile: t, end: moves[0]!.end });
      return;
    }
    const key = tileKey(t);
    setSelected(selected === key ? null : key);
  }

  function onPickEnd(end: End) {
    const t = hand.find((h) => tileKey(h) === selected);
    if (t) c.act({ type: 'play', player: me, tile: t, end });
  }

  // Hold a tile and drag it onto the board. A short press without moving is a tap.
  // The drag is followed on the window, so the drop is seen wherever the pointer is let go.
  const handlers = useRef({ move: onPointerMove, up: onPointerUp, cancel: onPointerCancel });
  handlers.current = { move: onPointerMove, up: onPointerUp, cancel: onPointerCancel };

  /**
   * Held for a moment: the tile turns end over end, and again and again while it's held (letting
   * go then doesn't pick or play it). In your hand, or lifted a little but still over your hand
   * with the finger resting; moving it, or holding it over the board, doesn't turn it.
   */
  function startHold(key: string) {
    clearTimeout(holdTimer.current);
    const turn = () => {
      const p = press.current;
      if (!p || p.key !== key) return;
      if (p.dragging && !overHand()) return;
      p.held = true;
      holdTimer.current = setTimeout(turn, HOLD_REFLIP_MS);
      setFlipped((s) => {
        const next = new Set(s);
        if (!next.delete(key)) next.add(key);
        return next;
      });
      setFlipping({ key, id: Date.now() });
      sfx.flip();
    };
    holdTimer.current = setTimeout(turn, HOLD_FLIP_MS);
  }

  /** The lifted tile is over your hand (where letting go would put it back among your tiles). */
  function overHand(): boolean {
    const p = press.current;
    const snap = slots.current;
    return !!p && !!snap && handSlot(snap, pointer.current.x, pointer.current.y, p.key) !== null;
  }

  function onPointerDown(e: RPointerEvent<HTMLButtonElement>, t: Tile) {
    if (e.button !== 0) return;
    e.preventDefault();
    const key = tileKey(t);
    press.current = { key, tile: t, x: e.clientX, y: e.clientY, dragging: false };
    trail.current = [];
    // Wake the sound now, while the finger is down: iPhones only let it start on a touch, and the
    // flip's clack comes from a timer a moment later.
    wakeSound();
    startHold(key);
    const move = (ev: PointerEvent) => handlers.current.move(ev);

    const up = (ev: PointerEvent) => {
      stop();
      handlers.current.up(ev);
    };
    const cancel = () => {
      stop();
      handlers.current.cancel();
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }

  /** Put the floating tile under the finger. */
  function placeDragTile() {
    const el = dragEl.current;
    if (el) el.style.translate = `${pointer.current.x}px ${pointer.current.y}px`;
  }

  function onPointerMove(e: PointerEvent) {
    const p = press.current;
    if (!p) return;
    pointer.current = { x: e.clientX, y: e.clientY };
    trail.current.push({ t: e.timeStamp, y: e.clientY });
    while (trail.current.length > 1 && e.timeStamp - trail.current[0]!.t > SLAM_TRAIL_MS) trail.current.shift();
    if (!p.dragging) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < (p.held ? HELD_DRAG_PX : DRAG_START_PX)) return;
      p.dragging = true;
      clearTimeout(holdTimer.current); // lifted: it turns again once the finger rests over your hand
      setFlipping(null);
      stillAt.current = { x: -1e6, y: -1e6 }; // (so the check below starts the wait for a rest)
      slots.current = snapshotHand();
      if (myTurn && movesFor(p.tile).length > 0) setSelected(p.key); // shows where it can go
      sfx.pick();
      setDrag({ key: p.key, tile: p.tile, hot: null, insertAt: null });
    }
    // Lifted: moving it about never turns it; resting over your hand does, after a moment.
    if (p.dragging && Math.hypot(e.clientX - stillAt.current.x, e.clientY - stillAt.current.y) > STILL_PX) {
      stillAt.current = { x: e.clientX, y: e.clientY };
      clearTimeout(holdTimer.current); // (a turn already under way finishes)
      if (overHand()) startHold(p.key);
    }
    placeDragTile();
    // The rest (what's under the finger) once per frame, however often the screen reports moves.
    if (!frame.current) frame.current = requestAnimationFrame(updateDrag);
  }

  function updateDrag() {
    frame.current = 0;
    const p = press.current;
    if (!p?.dragging) return;
    const { x, y } = pointer.current;
    const insertAt = slots.current ? handSlot(slots.current, x, y, p.key) : null;
    const hot = insertAt === null && myTurn && movesFor(p.tile).length > 0 ? dropTarget(x, y) : null;
    // Only redraw when something visible changes: the glowing end or the gap in the hand.
    setDrag((d) =>
      d && d.key === p.key && d.hot === hot && d.insertAt === insertAt ? d : { key: p.key, tile: p.tile, hot, insertAt },
    );
  }

  function endDrag() {
    press.current = null;
    slots.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    setDrag(null);
  }

  /** The floating tile glides from where it was let go to the middle of a slot. */
  function glideTo(p: { key: string; tile: Tile }, from: { x: number; y: number }, x: number, y: number) {
    const id = Date.now();
    setSnap({ key: p.key, tile: p.tile, x, y, dx: from.x - x, dy: from.y - y, id });
    setTimeout(() => setSnap((s) => (s?.id === id ? null : s)), 320);
  }

  function onPointerUp(e: PointerEvent) {
    const p = press.current;
    if (!p) return;
    clearTimeout(holdTimer.current);
    if (!p.dragging) {
      press.current = null;
      if (!p.held) onTapTile(p.tile);
      return;
    }
    const snapshot = slots.current;
    endDrag();
    const at = { x: e.clientX, y: e.clientY };

    // Let go over your hand: the tile takes that spot.
    const slot = snapshot ? handSlot(snapshot, at.x, at.y, p.key) : null;
    if (snapshot && slot !== null) {
      const keys = hand.map(tileKey).filter((k) => k !== p.key);
      keys.splice(slot, 0, p.key);
      setOrder(keys);
      setSettling(true);
      setSelected(null);
      glideTo(p, at, snapshot.centers[slot]!, snapshot.cy);
      sfx.count();
      return;
    }

    const moves = myTurn ? movesFor(p.tile) : [];
    const hot = dropTarget(at.x, at.y);
    const end: End | null = hot && moves.some((m) => m.end === hot) ? hot : null;
    if (end) {
      const power = slamPower(trail.current, at.y, e.timeStamp);
      if (power) slamTable(power);
      c.act({ type: 'play', player: me, tile: p.tile, end }, power || undefined);
      return;
    }
    // Let go somewhere else: the tile slides back to its place in your hand.
    setSelected(null);
    const home = snapshot?.keys.indexOf(p.key) ?? -1;
    if (snapshot && home !== -1) {
      glideTo(p, at, snapshot.centers[home]!, snapshot.cy);
    }
  }

  function onPointerCancel() {
    clearTimeout(holdTimer.current);
    endDrag();
  }

  let status: string;
  if (view.phase !== 'playing') status = 'Round over';
  else if (!myTurn)
    status = c.offline[view.current]
      ? `Waiting for ${names[view.current]} (offline)…`
      : `${names[view.current]} is thinking…`;
  else if (view.mustOpenWith) status = 'You have 6|6: tap it to start the round';
  else if (drag) status = 'Drop it on a glowing spot';
  else if (selected) status = 'Tap a glowing spot to choose the end';
  else if (view.canDraw) status = 'No tile fits: draw from the boneyard';
  else if (view.canPass) status = 'No tile fits, so you pass…';
  else status = view.line.length === 0 ? 'Your turn: play any tile' : 'Your turn: tap or drag a tile';

  // Seats around the table. Play passes to the right: the player after you sits on your right.
  const around: { player: number; pos: SeatPos }[] =
    players === 2
      ? [{ player: (me + 1) % 2, pos: 'top' }]
      : [
          { player: (me + 1) % 4, pos: 'right' },
          { player: (me + 2) % 4, pos: 'top' },
          { player: (me + 3) % 4, pos: 'left' },
        ];
  const edgeOf = (player: number) =>
    player === me ? 'bottom' : around.find((a) => a.player === player)?.pos ?? 'top';

  return (
    <div className={`game game-${players}p ${roundOver ? 'game-round-over' : ''} ${dealing ? 'dealing' : ''}`}>
      <header className="topbar">
        <div className="topbar-left">
          <button className="link-btn" onClick={c.onQuit} aria-label="Leave the game">
            ← <span className="wide-only">{c.roomCode ? 'Leave' : 'Menu'}</span>
          </button>
          {c.onWatch && !watching && (
            <button className="link-btn topbar-watch" onClick={c.onWatch} aria-label="Watch instead of playing" title="Watch instead">
              <EyeIcon /> <span className="wide-only">Watch</span>
            </button>
          )}
        </div>
        <div
          className="scores"
          onClick={() => setSheetOpen((o) => !o)}
          role="button"
          title="Score sheet"
          aria-label="Show the score sheet"
        >
          {[view.yourTeam, 1 - view.yourTeam].map((side) => (
            <div key={side} className={`score ${side === view.yourTeam ? 'score-mine' : ''}`}>
              <span className="score-name">{sideLabel(side)}</span>
              <span key={view.scores[side]} className="score-value score-pop">
                {view.scores[side]}
              </span>
            </div>
          ))}
          <div className="score score-target" title={`First side to ${view.targetScore} wins`}>
            <span className="score-name">
              <span className="wide-only">First </span>to
            </span>
            <span className="score-value">{view.targetScore}</span>
          </div>
        </div>
        <div className="round-label">
          {c.roomCode && <span className="room-chip">{c.roomCode}</span>}
          <span className="round-text">Round {view.round}</span>
          <button
            className="icon-btn"
            onClick={() => setSheetOpen((o) => !o)}
            aria-label="Score sheet"
            title="Score sheet"
          >
            <SheetIcon />
          </button>
          <button
            className="icon-btn"
            onClick={() => setMuted(!muted)}
            aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
            title={muted ? 'Sound off' : 'Sound on'}
          >
            {muted ? <SpeakerOff /> : <SpeakerOn />}
          </button>
          <button
            className={`icon-btn lite-btn ${lite ? 'lite-on' : ''}`}
            onClick={() => setLite(!lite)}
            aria-label={lite ? 'Turn light mode off' : 'Turn light mode on'}
            aria-pressed={lite}
            title={lite ? 'Light mode on' : 'Light mode off'}
          >
            <span aria-hidden>⚡</span>
          </button>
        </div>
      </header>

      <main className="table">
        {around.map(({ player, pos }) => (
          <Seat
            key={player}
            pos={pos}
            name={names[player]!}
            count={table.handCounts[player]!}
            active={view.phase === 'playing' && view.current === player}
            offline={c.offline[player]!}
            bot={c.bots[player]!}
            passId={passed?.seat === player ? passed.id : null}
            revealed={table.revealedHands?.[player] ?? null}
            winner={counted && !replayed && marked.has(player)}
            reaction={bubbles[player] ?? null}
            voice={c.voice?.seats[player] ?? null}
            onToggleVoice={() => c.voice?.toggleSilence(player)}
            clock={
              view.phase === 'playing' && view.current === player && c.turnTotalMs && c.turnRemainingMs !== null
                ? { key: turnKey, totalMs: c.turnTotalMs, remainingMs: c.turnRemainingMs }
                : null
            }
            hostMenu={
              c.host && !c.bots[player] ? <HostMenu host={c.host} slot={player} name={names[player]!} /> : null
            }
            peekMenu={
              c.peek?.ask && c.peek.mine?.seat !== player ? (
                <PeekMenu name={names[player]!} bot={c.bots[player]!} onAsk={() => c.peek!.ask!(player)} />
              ) : null
            }
          />
        ))}

        <div className={`board-wrap ${drag ? 'board-dragging' : ''}`}>
          {c.watchers && c.watchers.length > 0 && (
            <div className="watch-strip" aria-label="Watching">
              <EyeIcon />
              {c.watchers.map((w) => (
                <span key={w.slot} className={`watcher ${w.isYou ? 'mine' : ''}`}>
                  {bubbles[w.slot] && (
                    <span key={bubbles[w.slot]!.id} className="react-bubble react-bubble-watch" dir="auto">
                      {bubbles[w.slot]!.text}
                    </span>
                  )}
                  {w.isYou ? 'You' : w.name}
                  {c.voice?.seats[w.slot] && (
                    <SeatMic voice={c.voice.seats[w.slot]!} name={w.name} onToggle={() => c.voice!.toggleSilence(w.slot)} />
                  )}
                  {c.host && !w.isYou && <HostMenu host={c.host} slot={w.slot} name={w.name} />}
                </span>
              ))}
            </div>
          )}
          {(['bottom', 'right', 'top', 'left'] as const).map((edge) => (
            <div
              key={edge}
              className={`turn-edge turn-edge-${edge} ${view.phase === 'playing' && edgeOf(view.current) === edge ? 'on' : ''}`}
              aria-hidden
            />
          ))}
          <Board
            line={table.line}
            ghosts={ghosts}
            onPickEnd={onPickEnd}
            hotEnd={drag?.hot ?? null}
            me={me}
            players={players}
            names={names.map((n, i) => (i === me && !watching ? 'You' : n))}
            shake={shake}
          />
          {view.mode === 'draw2' && (
            <div className="boneyard" title="Tiles left to draw">
              <svg viewBox="-0.52 -1.02 1.04 2.04" className="boneyard-tile">
                <TileBack />
              </svg>
              <span>{table.boneyardCount}</span>
            </div>
          )}
          {!roundOver && (
            <ul className="log" aria-live="polite">
              {c.log.slice(-3).map((e) => (
                <li key={e.id}>{e.text}</li>
              ))}
            </ul>
          )}
        </div>
      </main>

      {sheetOpen && (
        <div className="sheet-pop" onClick={() => setSheetOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <ScoreSheet view={view} sideLabel={sideLabel} roomCode={c.roomCode} onClose={() => setSheetOpen(false)} />
          </div>
        </div>
      )}

      <footer className={`me ${myTurn ? 'me-active' : ''} ${c.voice?.joined ? 'me-in-voice' : ''}`}>
        {bubbles[me] && (
          <span key={bubbles[me].id} className="react-bubble react-bubble-me" dir="auto">
            {bubbles[me].text}
          </span>
        )}
        {c.voice && <VoiceButtons v={c.voice} className="voice-btns-game" />}
        {/* A watcher asking to see your tiles: just above your hand, clear of the buttons there. */}
        {!watching && c.peek && <PeekAsk peek={c.peek} />}
        <button
          className={`react-btn ${paletteOpen ? 'open' : ''}`}
          onClick={() => setPaletteOpen((o) => !o)}
          aria-label="Send a reaction"
          aria-expanded={paletteOpen}
        >
          😊
        </button>
        {paletteOpen && (
          <div className="react-palette" role="menu">
            {REACTIONS.map((r) => (
              <button
                key={r}
                role="menuitem"
                dir="auto"
                className={r.length <= 2 ? 'react-emoji' : 'react-phrase'}
                onClick={() => {
                  c.react(r);
                  setPaletteOpen(false);
                }}
              >
                {r}
              </button>
            ))}
          </div>
        )}
        {/* Between rounds the result floats just above your hand, over the table: nothing moves. */}
        {roundOver && counted && (
          <div className={`round-pop ${replaySteps > 0 && (stepTo || replayed) ? '' : 'round-pop-alone'}`}>
            <RoundCard view={view} names={names} sideLabel={sideLabel} teams={teams} c={c} compact />
            {replaySteps > 0 && (stepTo || replayed) && (
              <div className="replay-bar">
                {stepTo && (
                  <button
                    className="btn btn-small replay-btn"
                    onClick={() => goStep(shownStep - 1)}
                    disabled={shownStep === 0}
                    aria-label="One move back"
                  >
                    ◀<span className="replay-word"> Back</span>
                  </button>
                )}
                <span className="replay-caption" aria-live="polite">
                  <span className="replay-count">
                    {shownStep === 0 ? 'The deal' : `Move ${shownStep} of ${replaySteps}`}
                  </span>
                  {stepAction && <span className="replay-what"> · {describeStep(stepAction, names)}</span>}
                </span>
                {stepTo && (
                  <button
                    className="btn btn-small replay-btn"
                    onClick={() => goStep(shownStep + 1)}
                    disabled={shownStep >= replaySteps}
                    aria-label="One move forward"
                  >
                    <span className="replay-word">Forward </span>▶
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {watching && (
          <div className="watch-bar">
            <span>
              <EyeIcon /> You're watching
            </span>
            {c.peek && <PeekStatus peek={c.peek} names={names} />}
            {c.onTakeSeat &&
              !roundOver &&
              c.bots.map(
                (isBot, seat) =>
                  isBot && (
                    <button key={seat} className="btn btn-small" onClick={() => c.onTakeSeat!(seat)}>
                      Play for {names[seat]}
                    </button>
                  ),
              )}
          </div>
        )}
        {/* Phones: the newest move, here instead of on the board (where it would cover tiles). */}
        {!roundOver && c.log.length > 0 && (
          <div className="last-move" aria-hidden>
            {c.log[c.log.length - 1]!.text}
          </div>
        )}
        <div className="me-bar">
          <span className="me-name">
            {roundOver && view.roundResult!.winner === me && <span className="winner-star">★</span>}
            {names[me]}
            {watching && c.bots[me] && <span className="tag tag-dim">bot</span>}
            {watching && c.host && !c.bots[me] && <HostMenu host={c.host} slot={me} name={names[me]!} />}
            {watching && c.peek?.ask && c.peek.mine?.seat !== me && (
              <PeekMenu name={names[me]!} bot={c.bots[me]!} onAsk={() => c.peek!.ask!(me)} />
            )}
            {myTurn && <span className="turn-dot" />}
          </span>
          <span className="status">{status}</span>
          <span className="me-actions">
            {!watching && c.peek && <PeekEye peek={c.peek} />}
            {myTurn && view.canDraw && (
              <button className="btn btn-primary" onClick={() => c.act({ type: 'draw', player: me })}>
                Draw
              </button>
            )}
            {passed?.seat === me && (
              <span key={passed.id} className="pass-bubble pass-bubble-me">
                Pass
              </span>
            )}
          </span>
        </div>
        <div className="timer-track">
          {myTurn && c.turnTotalMs && c.turnRemainingMs !== null && (
            <TimerBar key={`${turnKey}:${c.turnTotalMs}`} totalMs={c.turnTotalMs} remainingMs={c.turnRemainingMs} />
          )}
        </div>
        <div ref={handRef} className={`hand ${settling ? 'hand-settling' : ''} ${watching ? 'hand-watching' : ''}`}>
          {watching &&
            !roundOver &&
            hand.length === 0 &&
            Array.from({ length: view.handCounts[me] ?? 0 }, (_, i) => (
              <span key={i} className="hand-tile hand-back" aria-hidden>
                <svg viewBox="-0.52 -1.02 1.04 2.04">
                  <TileBack />
                </svg>
              </span>
            ))}
          {hand.map((t, i) => {
            const key = tileKey(t);
            const playable = myTurn && movesFor(t).length > 0;
            // While a tile is dragged over the hand, the tiles between its old and new spot slide over.
            const snapshot = slots.current;
            const from = drag && snapshot ? snapshot.keys.indexOf(drag.key) : -1;
            const shift =
              drag?.insertAt != null && snapshot && from !== -1 ? shiftFor(snapshot, i, from, drag.insertAt) : 0;
            return (
              <button
                key={key}
                className={[
                  'hand-tile',
                  playable ? 'playable' : '',
                  myTurn && !playable ? 'dim' : '',
                  selected === key ? 'selected' : '',
                  drag?.key === key || snap?.key === key ? 'lifted' : '',
                  flipping?.key === key ? 'turning' : '',
                ].join(' ')}
                data-tile={key}
                style={{ '--i': i, '--shift': `${shift}px` } as CSSProperties}
                // Mouse and touch go through the pointer handlers; keyboard "clicks" (detail 0) still work.
                onClick={(e) => e.detail === 0 && onTapTile(t)}
                onPointerDown={(e) => !watching && onPointerDown(e, t)}
                onPointerEnter={(e) => !watching && onHoverTile(e, key)}
                onPointerLeave={(e) => onHoverTile(e, null)}
                onContextMenu={(e) => e.preventDefault()}
                aria-disabled={!playable}
                aria-label={`Tile ${t[0]} ${t[1]}`}
              >
                <span
                  key={flipping?.key === key ? flipping.id : 0}
                  className={`hand-face ${flipping?.key === key ? 'hand-flip' : ''}`}
                >
                  <TileSvg top={held(t)[0]} bottom={held(t)[1]} />
                </span>
              </button>
            );
          })}
          {roundOver && (
            <span className={`hand-pips ${counted && !replayed && marked.has(me) ? 'hand-pips-marked' : ''}`}>
              {counted && !replayed && marked.has(me) && <span className="winner-star">★</span>}
              {hand.length === 0 ? 'out!' : <CountUp to={handPips(hand)} />}
            </span>
          )}
        </div>
      </footer>

      {snap && (
        <div
          key={snap.id}
          className="drag-tile snap-back"
          style={{ left: snap.x, top: snap.y, '--dx': `${snap.dx}px`, '--dy': `${snap.dy}px` } as CSSProperties}
          aria-hidden
        >
          <TileSvg top={held(snap.tile)[0]} bottom={held(snap.tile)[1]} />
        </div>
      )}

      {drag && (
        <div
          className="drag-tile"
          ref={(el) => {
            dragEl.current = el;
            placeDragTile();
          }}
          aria-hidden
        >
          <span
            key={flipping?.key === drag.key ? flipping.id : 0}
            className={`hand-face ${flipping?.key === drag.key ? 'hand-flip' : ''}`}
          >
            <TileSvg top={held(drag.tile)[0]} bottom={held(drag.tile)[1]} />
          </span>
        </div>
      )}

    </div>
  );
}

/** A brass ring around someone's name plate that drains as their turn clock runs down. */
/** "Majed played 4|6", "Sam passed". */
function describeStep(a: Action, names: string[]): string {
  const who = names[a.player] ?? '';
  if (a.type === 'play') return `${who} played ${a.tile[0]}|${a.tile[1]}`;
  if (a.type === 'pass') return `${who} passed`;
  return `${who} drew`;
}

function SeatClock({ totalMs, remainingMs }: { totalMs: number; remainingMs: number }) {
  const [delay] = useState(() => -Math.max(0, totalMs - remainingMs));
  // Sized to the name plate it sits on, measured once.
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const plate = ref.current?.parentElement;
    if (!plate) return;
    const measure = () => setSize({ w: plate.offsetWidth + 6, h: plate.offsetHeight + 6 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(plate);
    return () => ro.disconnect();
  }, []);
  // The outline's real length (straight sides plus the rounded corners), not pathLength,
  // which some phone browsers ignore on a rect.
  const R = 10;
  const len = size ? 2 * (size.w - 3 + size.h - 3) - 8 * R + 2 * Math.PI * R : 0;
  const timing = { animationDuration: `${totalMs}ms`, animationDelay: `${delay}ms`, '--len': `${len}` } as CSSProperties;
  return (
    <svg ref={ref} className="seat-clock" width={size?.w ?? 0} height={size?.h ?? 0} aria-hidden>
      {size && (
        <>
          <rect x={1.5} y={1.5} width={size.w - 3} height={size.h - 3} rx={R} className="seat-clock-track" />
          <rect
            x={1.5}
            y={1.5}
            width={size.w - 3}
            height={size.h - 3}
            rx={R}
            className="seat-clock-left"
            style={timing}
          />
        </>
      )}
    </svg>
  );
}

/** Counts down from whatever was left when your turn began (mounted fresh each turn). */
function TimerBar({ totalMs, remainingMs }: { totalMs: number; remainingMs: number }) {
  const [delay] = useState(() => -Math.max(0, totalMs - remainingMs));
  return (
    <div
      className="timer-fill"
      style={{ animationDuration: `${totalMs}ms`, animationDelay: `${delay}ms` }}
    />
  );
}

function Seat({
  pos,
  name,
  count,
  active,
  offline,
  bot,
  passId,
  revealed,
  winner,
  reaction,
  voice,
  onToggleVoice,
  clock,
  hostMenu,
  peekMenu,
}: {
  pos: SeatPos;
  name: string;
  count: number;
  active: boolean;
  offline: boolean;
  bot: boolean;
  passId: number | null;
  /** Face-up tiles once the round is over. */
  revealed: Tile[] | null;
  winner: boolean;
  reaction: { text: string; id: number } | null;
  /** Their voice chat, if they're in it. */
  voice: SeatVoiceUi | null;
  onToggleVoice: () => void;
  /** Their turn clock, when the room has a timer. */
  clock: { key: string; totalMs: number; remainingMs: number } | null;
  /** The host's ⋯ menu for this player. */
  hostMenu: ReactNode;
  /** Watching: the eye to ask to see this player's tiles. */
  peekMenu: ReactNode;
}) {
  const side = pos !== 'top';
  return (
    <div
      className={[
        'seat',
        `seat-${pos}`,
        active ? 'seat-active' : '',
        offline ? 'seat-offline' : '',
        revealed ? 'seat-revealed' : '',
        winner ? 'seat-winner' : '',
        voice?.speaking && !voice.silenced ? 'seat-speaking' : '',
      ].join(' ')}
    >
      {reaction && (
        <span key={reaction.id} className="react-bubble" dir="auto">
          {reaction.text}
        </span>
      )}
      {passId !== null && (
        <span key={passId} className="pass-bubble">
          Pass
        </span>
      )}
      <div className="seat-label">
        {clock && <SeatClock key={`${clock.key}:${clock.totalMs}`} totalMs={clock.totalMs} remainingMs={clock.remainingMs} />}
        {winner && <span className="winner-star">★</span>}
        <span className="seat-name">{name}</span>
        {voice && <SeatMic voice={voice} name={name} onToggle={onToggleVoice} />}
        {hostMenu}
        {peekMenu}
        {bot && <span className="tag tag-dim">bot</span>}
        {/* Hangs under the plate instead of widening it: a long name going offline mustn't push the board. */}
        {offline && <span className="tag tag-dim tag-offline">offline</span>}
        {/* Always there (just hidden off-turn), so the name plate doesn't widen on their turn and
            nudge the whole table. */}
        <span className={`thinking ${active ? '' : 'thinking-off'}`} aria-label={active ? 'thinking' : undefined}>
          <i />
          <i />
          <i />
        </span>
      </div>
      {revealed ? (
        <div className="seat-tiles seat-tiles-open" aria-label={`${revealed.length} tiles left`}>
          {revealed.length === 0 && <span className="seat-out">out!</span>}
          {revealed.map((t) =>
            side ? (
              <svg key={tileKey(t)} viewBox="-1.02 -0.52 2.04 1.04" className="open-tile open-tile-side">
                <g transform={`rotate(${pos === 'left' ? -90 : 90})`}>
                  <TileFace top={t[0]} bottom={t[1]} />
                </g>
              </svg>
            ) : (
              <TileSvg key={tileKey(t)} top={t[0]} bottom={t[1]} className="open-tile" />
            ),
          )}
          {revealed.length > 0 && (
            <span className="seat-count seat-pips">
              <CountUp to={handPips(revealed)} />
            </span>
          )}
        </div>
      ) : (
        <div className="seat-tiles" aria-label={`${count} tiles`}>
          {/* Seats at the sides hold their tiles lying sideways, stacked in one column. */}
          {Array.from({ length: count }, (_, i) =>
            pos === 'top' ? (
              <svg key={i} viewBox="-0.52 -1.02 1.04 2.04" className="back-tile" style={{ '--i': i } as CSSProperties}>
                <TileBack />
              </svg>
            ) : (
              <svg
                key={i}
                viewBox="-1.02 -0.52 2.04 1.04"
                className="back-tile back-tile-side"
                style={{ '--i': i } as CSSProperties}
              >
                <g transform="rotate(90)">
                  <TileBack />
                </g>
              </svg>
            ),
          )}
          <span className="seat-count">{count}</span>
        </div>
      )}
    </div>
  );
}

function SpeakerOn() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

function SpeakerOff() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M17 9l5 6M22 9l-5 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** A number that climbs from 0 to `to` after the tiles have flipped up. */
function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now() + REVEAL_PAUSE_MS;
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / COUNT_MS));
      setN(Math.round(to * (1 - Math.pow(1 - k, 2))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <span className="count-up">{n}</span>;
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline-icon">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function SheetIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <rect x="5" y="3" width="14" height="18" rx="2" stroke="currentColor" strokeWidth="2" fill="none" />
      <path d="M8.5 8h7M8.5 12h7M8.5 16h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
