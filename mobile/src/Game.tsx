import { memo, useEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from 'react';
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { NavigationBar } from 'expo-navigation-bar';
import {
  handPips,
  openEnds,
  otherPip,
  PEEK_ASK_MS,
  predictPlay,
  REACTIONS,
  replayFrame,
  replayLength,
  sameTile,
  tileKey,
  type Action,
  type End,
  type PlayerView,
  type RoomView,
  type Tile,
} from '@domino/engine';
import { Board, SLAM_LAND_MS, type BoardApi, type Ghost } from './Board';
import type { RoomApi } from './net';
import { RoundCard, ScoreSheet } from './RoundCard';
import { sfx, useMuted } from './sound';
import { TileImage, TileRow } from './Tile';
import { confirm } from './confirm';
import { EyeIcon, SheetIcon, SpeakerIcon } from './icons';
import { SeatMic, seatVoices, VoiceButtons, type SeatVoice } from './VoiceButtons';
import { mySlot, type VoiceApi } from './voice/useVoice';
import { setLite, useLite } from './lite';
import { C, F, TEX } from './theme';
import { Btn, LinkBtn, Tag, Texture } from './ui';

/** End of a round: tiles turn up, pips are counted for a moment, then the result shows. */
const REVEAL_MS = 1850;
const DRAG_START_PX = 18;
/** Once a held tile has started turning, the finger can wander this far and it keeps turning. */
const HELD_DRAG_PX = 40;
/** Lifted over your hand, the finger counts as resting (and the tile turns) within this. */
const STILL_PX = 10;
/** Hold a tile this long (without moving it) and it turns end over end, then again this often. */
const HOLD_FLIP_MS = 450;
const HOLD_REFLIP_MS = 600;
/** A slam: the drag ends with a quick flick down (the same feel as the website). */
const SLAM_DROP_PX = 30;
const SLAM_DROP_MS = 250;
const SLAM_SPEED = 0.35;
const SLAM_FULL_SPEED = 1;
const SLAM_SOFT = 0.8;
const SLAM_TRAIL_MS = 300;
const HAND_GAP = 4;

/** The same point in the game: nobody has moved since. */
function sameMoment(a: PlayerView, b: PlayerView): boolean {
  return (
    a.round === b.round &&
    a.phase === b.phase &&
    a.current === b.current &&
    a.line.length === b.line.length &&
    a.boneyardCount === b.boneyardCount &&
    a.hand.length === b.hand.length
  );
}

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

function describeStep(a: Action, names: string[]): string {
  const who = names[a.player] ?? '';
  if (a.type === 'play') return `${who} played ${a.tile[0]}|${a.tile[1]}`;
  if (a.type === 'pass') return `${who} passed`;
  return `${who} drew`;
}

type Bubble = { text: string; id: number };

export function GameScreen({
  room,
  view: rv,
  onError,
  practice = false,
  voice,
}: {
  room: RoomApi;
  view: RoomView;
  onError: (e: string) => void;
  /** Against bots on this phone: leave straight away, nobody to watch or wait for. */
  practice?: boolean;
  /** Voice chat (none in practice). */
  voice?: VoiceApi;
}) {
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  /** The phone turned on its side: the website's sideways layout. */
  const wide = screenW > screenH;
  const lite = useLite();
  /** The bar with your hand, measured: the emoji palette opens just above it. */
  const [meH, setMeH] = useState(0);
  /** How wide the side players' plates are: the board keeps its tiles out from under them. */
  const [sideW, setSideW] = useState<Record<string, number>>({});
  const sideGuard = Math.max(0, ...Object.values(sideW)) + (wide ? 10 : 4);
  const serverGame = rv.game!;
  // Your own move shows at once; the server's answer replaces it (or puts the tile back) a moment later.
  const [predicted, setPredicted] = useState<{ base: PlayerView; view: PlayerView } | null>(null);
  const view = predicted && sameMoment(predicted.base, serverGame) ? predicted.view : serverGame;
  const names = rv.seats.map((s) => s.name);
  const bots = rv.seats.map((s) => s.kind === 'bot');
  const offline = rv.seats.map((s) => s.kind === 'human' && !s.connected);
  const me = view.you;
  const players = view.handCounts.length;
  const teams = view.mode === 'block4';
  const watching = view.spectating;
  const myTurn = !watching && view.phase === 'playing' && view.current === me;
  const turnKey = `${view.round}:${view.line.length}:${view.current}:${view.phase}`;
  const roundOver = view.phase !== 'playing' && view.roundResult !== null;
  const [muted, setMuted] = useMuted();

  async function act(action: Action, slam?: number) {
    if (action.type === 'play') {
      const next = predictPlay(serverGame, action.tile, action.end);
      if (next) setPredicted({ base: serverGame, view: next });
    }
    const r = await room.act(action, slam);
    if (!r.ok) {
      setPredicted(null);
      onError(r.error);
    }
  }
  const run = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    if (!r.ok && r.error) onError(r.error);
  };

  // ---- Sounds for what just happened (the same as the website) ----
  const prevView = useRef<PlayerView | null>(null);
  const [passed, setPassed] = useState<{ seat: number; id: number } | null>(null);
  useEffect(() => {
    const p = prevView.current;
    prevView.current = view;
    if (!p || p.round !== view.round) {
      if (view.phase === 'playing' && view.line.length === 0) {
        // Dealing: a patter of tiles sliding out.
        let n = 0;
        const ticks = setInterval(() => {
          sfx.deal();
          if (++n >= 9) clearInterval(ticks);
        }, 90);
      }
      if (view.phase === 'playing' && view.current === view.you && !view.spectating) setTimeout(() => sfx.turn(), 900);
      return;
    }
    if (p === view) return;
    const played = view.line.length > p.line.length;
    const drew = p.boneyardCount - view.boneyardCount;
    if (played) sfx.play();
    if (drew > 0 && !played) sfx.draw();
    const didPass =
      !played && drew <= 0 && p.current !== view.current && p.phase === 'playing' && view.phase === 'playing' && view.line.length >= p.line.length;
    if (didPass) {
      sfx.pass();
      const id = Date.now();
      setPassed({ seat: p.current, id });
      setTimeout(() => setPassed((cur) => (cur?.id === id ? null : cur)), 1800);
    }
    if (p.phase === 'playing' && view.phase !== 'playing' && view.roundResult) {
      const r = view.roundResult;
      let k = 0;
      const ticker = setInterval(() => {
        sfx.count();
        if (++k >= 12) clearInterval(ticker);
      }, 100);
      setTimeout(() => {
        if (view.phase === 'gameOver') (view.winningTeam === view.yourTeam ? sfx.fanfare : sfx.lose)();
        else if (r.winningTeam === null) sfx.knock();
        else if (r.winningTeam === view.yourTeam) sfx.win();
        else sfx.lose();
      }, REVEAL_MS);
      return;
    }
    const nowMine = view.phase === 'playing' && view.current === view.you && !view.spectating;
    const wasMine = p.phase === 'playing' && p.current === p.you && !p.spectating;
    if (nowMine && !wasMine) setTimeout(() => sfx.turn(), played ? 250 : 0);
  }, [view]);

  // Ticks for the last five seconds of your turn.
  useEffect(() => {
    if (!myTurn || !rv.timer || rv.turnRemainingMs === null) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let s = 5; s >= 1; s--) {
      const at = rv.turnRemainingMs - s * 1000;
      if (at >= 0) timers.push(setTimeout(() => sfx.tick(s <= 2), at));
    }
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey, myTurn]);

  // A tile slammed down: the tiles around it rattle. Only when a player does it (a fast flick onto
  // the board), never on its own. Yours shows at once; someone else's when the server says so.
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
    if (room.slam) slamTable(room.slam.power);
  }, [room.slam?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Reactions: the newest one per seat floats for a moment ----
  const [bubbles, setBubbles] = useState<Record<number, Bubble>>({});
  useEffect(() => {
    const r = room.reaction;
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
  }, [room.reaction?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [palette, setPalette] = useState(false);
  const [sheet, setSheet] = useState(false);

  // ---- End of a round: the result shows once the hands are counted ----
  const [counted, setCounted] = useState(false);
  useEffect(() => {
    setCounted(false);
    if (!roundOver) return;
    const t = setTimeout(() => setCounted(true), REVEAL_MS);
    return () => clearTimeout(t);
  }, [roundOver, view.round]);
  const marked = useMemo(() => {
    const r = view.roundResult;
    if (!roundOver || !r) return new Set<number>();
    if (r.winner !== null) return new Set([r.winner]);
    const low = Math.min(...r.pips);
    return new Set(r.pips.flatMap((p, i) => (p === low ? [i] : [])));
  }, [roundOver, view.roundResult]);

  // ---- Between rounds the host can step back through the finished round ----
  const [pending, setPending] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (pending !== undefined && rv.replayStep === pending) setPending(undefined);
  }, [rv.replayStep, pending]);
  useEffect(() => setPending(undefined), [serverGame.round, serverGame.phase]);
  const stepWanted = pending !== undefined ? pending : rv.replayStep;
  const replaySteps = roundOver && view.replay ? replayLength(view.replay.actions) : 0;
  const replayStep = roundOver && view.replay && stepWanted != null ? Math.min(stepWanted, replaySteps) : null;
  const replayed = useMemo(
    () => (replayStep === null || !view.replay ? null : replayFrame(view, view.replay, replayStep)),
    [view, replayStep],
  );
  const table = replayed?.view ?? view;
  const shownStep = replayStep ?? replaySteps;
  const stepAction = replayed ? replayed.action : roundOver ? (view.replay?.actions.at(-1) ?? null) : null;
  const goStep = rv.isHost
    ? (n: number) => {
        const step = n >= replaySteps ? null : Math.max(0, n);
        setPending(step);
        void room.replay(step).then((r) => {
          if (!r.ok) {
            setPending(undefined);
            onError(r.error);
          }
        });
      }
    : null;

  // ---- Your hand: sorted, rearrange by dragging; tiles you turned show their ends swapped ----
  const [order, setOrder] = useState<string[]>([]);
  const [flipped, setFlipped] = useState<Set<string>>(() => new Set());
  const [flipping, setFlipping] = useState<{ key: string; id: number } | null>(null);
  useEffect(() => {
    setOrder([]);
    setFlipped(new Set());
  }, [view.round]);
  const held = (t: Tile): Tile => (flipped.has(tileKey(t)) ? [t[1], t[0]] : t);
  const hand = useMemo(() => {
    const sorted = table.hand.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const byKey = new Map(sorted.map((t) => [tileKey(t), t]));
    const kept = order.filter((k) => byKey.has(k));
    const rest = sorted.map(tileKey).filter((k) => !kept.includes(k));
    return [...kept, ...rest].map((k) => byKey.get(k)!);
  }, [table.hand, order]);
  const movesFor = (t: Tile) => view.legalMoves.filter((m) => sameTile(m.tile, t));

  const [selected, setSelected] = useState<string | null>(null);
  /** The tile in your fingers: the board end it's over, or the spot in your hand it would take. */
  const [drag, setDrag] = useState<{ key: string; tile: Tile; hot: End | null; insertAt: number | null } | null>(null);
  /** A tile let go over your hand (or nowhere useful) gliding to its spot there. */
  const [glide, setGlide] = useState<{ key: string; tile: Tile; id: number } | null>(null);
  /** Just dropped into a new spot: the hand takes the new order without sliding again. */
  const [settling, setSettling] = useState(false);

  const ghosts: Ghost[] = useMemo(() => {
    if (!selected || !myTurn) return [];
    const t = hand.find((h) => tileKey(h) === selected);
    if (!t) return [];
    const ends = openEnds(view.line);
    if (!ends) {
      if (movesFor(t).length === 0) return [];
      return [{ end: 'right' as End, placed: { tile: t, left: t[0], right: t[1], player: me, order: 0 } }];
    }
    return view.legalMoves
      .filter((m) => sameTile(m.tile, t))
      .map((m) => {
        const pip = m.end === 'left' ? ends.left : ends.right;
        const other = otherPip(t, pip);
        const o = view.line.length;
        return {
          end: m.end,
          placed: m.end === 'left' ? { tile: t, left: other, right: pip, player: me, order: o } : { tile: t, left: pip, right: other, player: me, order: o },
        };
      });
  }, [selected, myTurn, view.line, view.legalMoves, hand, me]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the turn moves on, drop a tapped selection (a drag carries on).
  useEffect(() => {
    const p = press.current;
    if (p?.dragging) {
      setSelected(myTurn && movesFor(p.tile).length > 0 ? p.key : null);
      setDrag((d) => d && { ...d, hot: null });
      return;
    }
    setSelected(null);
  }, [turnKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function onTapTile(t: Tile) {
    if (!myTurn) return;
    const moves = movesFor(t);
    if (moves.length === 0) return;
    if (moves.length === 1) {
      void act({ type: 'play', player: me, tile: t, end: moves[0]!.end });
      return;
    }
    const key = tileKey(t);
    setSelected(selected === key ? null : key);
  }
  function onPickEnd(end: End) {
    const t = hand.find((h) => tileKey(h) === selected);
    if (t) void act({ type: 'play', player: me, tile: t, end });
  }

  // ---- Holding and dragging a tile ----
  const tileW = wide ? 30 : Math.min(46, (screenW - 32 - HAND_GAP * Math.max(0, hand.length - 1)) / Math.max(hand.length, 7));
  const board = useRef<BoardApi>(null);
  const handBox = useRef<ComponentRef<typeof View>>(null);
  const handRect = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const measureHand = () => handBox.current?.measureInWindow((x, y, w, h) => (handRect.current = { x, y, w, h }));
  const press = useRef<{ key: string; tile: Tile; dragging: boolean; held?: boolean } | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stillAt = useRef({ x: 0, y: 0 });
  const pointer = useRef({ x: 0, y: 0 });
  const trail = useRef<{ t: number; y: number }[]>([]);
  const dragPos = useState(() => new Animated.ValueXY())[0];

  /** The slot (0-based) the finger is over in your hand, or null if it isn't over your hand. */
  function handSlot(x: number, y: number, draggedKey: string): number | null {
    const r = handRect.current;
    if (y < r.y - 30 || y > r.y + r.h + 10 || x < r.x - 10 || x > r.x + r.w + 10) return null;
    const n = hand.length;
    const total = n * tileW + (n - 1) * HAND_GAP;
    const start = r.x + (r.w - total) / 2;
    let index = 0;
    hand.forEach((t, i) => {
      if (tileKey(t) !== draggedKey && x > start + i * (tileW + HAND_GAP) + tileW / 2) index++;
    });
    return index;
  }
  /** Where slot `i` of your hand is on the screen (the floating tile's top-left corner, for gliding there). */
  function slotPoint(i: number) {
    const r = handRect.current;
    const n = hand.length;
    const total = n * tileW + (n - 1) * HAND_GAP;
    const x = r.x + (r.w - total) / 2 + i * (tileW + HAND_GAP);
    const y = r.y + (r.h - tileW * 2) / 2;
    return { x: x - tileW * 0.075, y: y - tileW * 0.15 };
  }
  /** The floating tile glides from where it was let go into a spot in your hand, then the tile there shows. */
  function glideTo(p: { key: string; tile: Tile }, slot: number) {
    const id = Date.now();
    setGlide({ key: p.key, tile: p.tile, id });
    Animated.timing(dragPos, {
      toValue: slotPoint(slot),
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: NATIVE,
    }).start(() => setGlide((g) => (g?.id === id ? null : g)));
  }
  const overHand = () => {
    const p = press.current;
    return !!p && handSlot(pointer.current.x, pointer.current.y, p.key) !== null;
  };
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
  function endDrag() {
    clearTimeout(holdTimer.current);
    press.current = null;
    setDrag(null);
  }
  // A new round, or a tile leaving your hand under your finger, ends any drag.
  const handKeys = view.hand.map(tileKey).sort().join(',');
  useEffect(() => {
    if (press.current) endDrag();
  }, [view.round, handKeys]);

  const gestures = {
    down(t: Tile, e: GestureResponderEvent) {
      if (watching) return;
      const key = tileKey(t);
      press.current = { key, tile: t, dragging: false };
      pointer.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
      trail.current = [];
      measureHand();
      startHold(key);
    },
    move(g: PanResponderGestureState) {
      const p = press.current;
      if (!p) return;
      pointer.current = { x: g.moveX, y: g.moveY };
      const now = Date.now();
      trail.current.push({ t: now, y: g.moveY });
      while (trail.current.length > 1 && now - trail.current[0]!.t > SLAM_TRAIL_MS) trail.current.shift();
      if (!p.dragging) {
        if (Math.hypot(g.dx, g.dy) < (p.held ? HELD_DRAG_PX : DRAG_START_PX)) return;
        p.dragging = true;
        clearTimeout(holdTimer.current);
        setFlipping(null);
        stillAt.current = { x: -1e6, y: -1e6 };
        if (myTurn && movesFor(p.tile).length > 0) setSelected(p.key);
        sfx.pick();
        dragPos.stopAnimation();
        setGlide(null);
        setSettling(false);
        setDrag({ key: p.key, tile: p.tile, hot: null, insertAt: null });
      }
      // Lifted: moving it about never turns it; resting over your hand does, after a moment.
      if (Math.hypot(g.moveX - stillAt.current.x, g.moveY - stillAt.current.y) > STILL_PX) {
        stillAt.current = { x: g.moveX, y: g.moveY };
        clearTimeout(holdTimer.current);
        if (overHand()) startHold(p.key);
      }
      dragPos.setValue({ x: g.moveX - tileW / 2, y: g.moveY - tileW * 1.4 });
      const insertAt = handSlot(g.moveX, g.moveY, p.key);
      const hot = insertAt === null && myTurn && movesFor(p.tile).length > 0 ? (board.current?.dropTarget(g.moveX, g.moveY) ?? null) : null;
      setDrag((d) => (d && d.key === p.key && d.hot === hot && d.insertAt === insertAt ? d : { key: p.key, tile: p.tile, hot, insertAt }));
    },
    up(g: PanResponderGestureState) {
      const p = press.current;
      if (!p) return;
      clearTimeout(holdTimer.current);
      if (!p.dragging) {
        press.current = null;
        if (!p.held) onTapTile(p.tile);
        return;
      }
      endDrag();
      // Let go over your hand: the tile takes that spot.
      const slot = handSlot(g.moveX, g.moveY, p.key);
      if (slot !== null) {
        const keys = hand.map(tileKey).filter((k) => k !== p.key);
        keys.splice(slot, 0, p.key);
        setOrder(keys);
        setSettling(true);
        setSelected(null);
        glideTo(p, slot);
        sfx.count();
        return;
      }
      const moves = myTurn ? movesFor(p.tile) : [];
      const hot = board.current?.dropTarget(g.moveX, g.moveY) ?? null;
      const end = hot && moves.some((m) => m.end === hot) ? hot : null;
      if (end) {
        const power = slamPower(trail.current, g.moveY, Date.now());
        if (power) slamTable(power);
        void act({ type: 'play', player: me, tile: p.tile, end }, power || undefined);
        return;
      }
      // Let go somewhere else: the tile slides back to its place in your hand.
      setSelected(null);
      const home = hand.findIndex((t) => tileKey(t) === p.key);
      if (home !== -1) glideTo(p, home);
    },
    cancel() {
      endDrag();
    },
  };
  const gestureRef = useRef(gestures);
  gestureRef.current = gestures;

  // ---- What to say under your name ----
  let status: string;
  if (view.phase !== 'playing') status = 'Round over';
  else if (watching) status = `${names[view.current]} is thinking…`;
  else if (!myTurn) status = offline[view.current] ? `Waiting for ${names[view.current]} (offline)…` : `${names[view.current]} is thinking…`;
  else if (view.mustOpenWith) status = 'You have 6|6: tap it to start the round';
  else if (drag) status = 'Drop it on a glowing spot';
  else if (selected) status = 'Tap a glowing spot to choose the end';
  else if (view.canDraw) status = 'No tile fits: draw from the boneyard';
  else if (view.canPass) status = 'No tile fits, so you pass…';
  else status = view.line.length === 0 ? 'Your turn: play any tile' : 'Your turn: tap or drag a tile';

  const sideLabel = (side: number) =>
    teams
      ? watching
        ? side === 0
          ? `${names[0]} & ${names[2]}`
          : `${names[1]} & ${names[3]}`
        : side === view.yourTeam
          ? 'Us'
          : 'Them'
      : names[side]!;

  // Seats around the table. Play passes to the right: the player after you sits on your right.
  const voices = seatVoices(voice, rv);
  const around: { player: number; pos: 'top' | 'left' | 'right' }[] =
    players === 2
      ? [{ player: (me + 1) % 2, pos: 'top' }]
      : [
          { player: (me + 1) % 4, pos: 'right' },
          { player: (me + 2) % 4, pos: 'top' },
          { player: (me + 3) % 4, pos: 'left' },
        ];

  const onQuit = () => {
    if (rv.watching || practice) return room.leave();
    confirm({
      title: 'Leave this game?',
      message: 'A bot will play your tiles.',
      cancel: 'Stay',
      choices: [{ text: 'Leave', primary: true, onPress: room.leave }],
    });
  };
  const onWatch = () =>
    confirm({
      title: 'Watch instead?',
      message: 'A bot will play your tiles, and anyone watching can take your seat.',
      cancel: 'Keep playing',
      choices: [{ text: 'Watch', primary: true, onPress: () => void run(room.watch()) }],
    });
  const onTakeSeat = rv.watching ? (seat: number) => void run(room.seat(seat)) : undefined;
  const hostKick = (slot: number, name: string) =>
    rv.isHost &&
    confirm({
      title: `Remove ${name}?`,
      message: 'They can come back with the code.',
      choices: [{ text: 'Remove', primary: true, onPress: () => void run(room.kick(slot)) }],
    });
  const askPeek = (seat: number) => {
    const bot = bots[seat];
    confirm({
      title: bot ? `Watch ${names[seat]}'s tiles?` : `Ask to watch ${names[seat]}'s tiles?`,
      message: bot ? undefined : 'They can say yes or no.',
      choices: [{ text: bot ? 'Watch' : 'Ask', primary: true, onPress: () => void run(room.peekAsk(seat)) }],
    });
  };

  const waiting = rv.watching || (rv.you !== null && rv.ready.includes(rv.you));
  const waitingFor = rv.seats.filter((s) => s.kind === 'human' && s.connected && !rv.ready.includes(s.seat)).map((s) => (s.isYou ? 'you' : s.name));

  const clockFor = (player: number) =>
    view.phase === 'playing' && view.current === player && rv.turnTotalMs && rv.turnRemainingMs !== null
      ? { key: `${turnKey}:${rv.turnTotalMs}`, total: rv.turnTotalMs, left: rv.turnRemainingMs }
      : null;

  return (
    <View style={[styles.game, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      {/* Full screen while playing, like the website: Android's bars hide, and come back for a moment
          when you swipe in from the edge. Leaving the game brings them back. */}
      <StatusBar hidden />
      <NavigationBar hidden />
      {/* Top bar, the website's: leave and watch; the scores; score sheet, sound and lite mode. */}
      <View style={[styles.topbar, wide && styles.topbarWide, !lite && styles.topbarShadow, { paddingTop: insets.top + (wide ? 2 : 6) }]}>
        <Texture source={TEX.walnut} />
        <View style={[styles.row, { gap: 14 }]}>
          <Pressable onPress={onQuit} hitSlop={12} accessibilityLabel="Leave the game">
            {({ pressed }) => <Text style={[styles.back, pressed && { opacity: 0.6 }]}>←</Text>}
          </Pressable>
          {!rv.watching && !practice && (
            <Pressable onPress={onWatch} hitSlop={10} accessibilityLabel="Watch instead of playing">
              <EyeIcon color={C.brassHi} />
            </Pressable>
          )}
        </View>
        <Pressable style={styles.scores} onPress={() => setSheet(true)} accessibilityLabel="Show the score sheet">
          {[view.yourTeam, 1 - view.yourTeam].map((side) => (
            <View key={side} style={[styles.score, wide && styles.scoreWide, !lite && styles.scoreShadow]}>
              <Text style={[styles.scoreName, wide && styles.scoreNameWide]} numberOfLines={1}>
                {sideLabel(side)}
              </Text>
              <Text style={[styles.scoreValue, wide && styles.scoreValueWide]}>{view.scores[side]}</Text>
            </View>
          ))}
          <View style={[styles.score, wide && styles.scoreWide, !lite && styles.scoreShadow]}>
            <Text style={[styles.scoreName, wide && styles.scoreNameWide]}>to</Text>
            <Text style={[styles.scoreValue, wide && styles.scoreValueWide]}>{view.targetScore}</Text>
          </View>
        </Pressable>
        <View style={styles.row}>
          <Pressable onPress={() => setSheet(true)} hitSlop={6} style={styles.iconBtn} accessibilityLabel="Score sheet">
            <SheetIcon color={C.cream} />
          </Pressable>
          <Pressable onPress={() => setMuted(!muted)} hitSlop={6} style={styles.iconBtn} accessibilityLabel={muted ? 'Turn sound on' : 'Turn sound off'}>
            <SpeakerIcon off={muted} color={C.cream} />
          </Pressable>
          {/* Off: a grey bolt, crossed out. On: a gold bolt on a lit gold disc. */}
          <Pressable
            onPress={() => setLite(!lite)}
            hitSlop={6}
            style={[styles.iconBtn, lite && styles.liteOn]}
            accessibilityLabel={lite ? 'Turn lite mode off' : 'Turn lite mode on'}
          >
            <Text style={[styles.bolt, !lite && styles.boltOff]}>⚡</Text>
            {!lite && <View style={styles.boltSlash} pointerEvents="none" />}
          </Pressable>
        </View>
      </View>

      {/* The table. */}
      <View style={[styles.table, wide && styles.tableWide, !lite && !wide && styles.tableShadow]}>
        {/* Felt in a walnut rim, a brass line where they meet, a brass stud on each corner.
            Sideways, like the website: no rim, the felt takes it all. */}
        {!wide && <Texture source={TEX.walnut} />}
        <Texture source={TEX.felt} inset={wide ? 0 : RIM} radius={14} />
        <View style={[styles.feltEdge, wide && styles.feltEdgeWide, !lite && styles.feltEdgeShadow]} pointerEvents="none" />
        {!wide &&
          STUDS.map((at, i) => (
            <View key={i} style={[styles.stud, at]} pointerEvents="none" />
          ))}
        <View style={wide ? styles.boardAreaWide : styles.boardArea}>
          <Board
            line={table.line}
            ghosts={ghosts}
            hotEnd={drag?.hot ?? null}
            onPickEnd={onPickEnd}
            api={board}
            me={me}
            players={players}
            names={names.map((n, i) => (i === me && !watching ? 'You' : n))}
            shake={shake}
            sideGuard={sideGuard}
          />
        </View>
        {around.map(({ player, pos }) => (
          <Seat
            key={player}
            pos={pos}
            wide={wide}
            roundOver={roundOver}
            onWidth={
              pos === 'top'
                ? undefined
                : (width) => setSideW((was) => (Math.abs((was[pos] ?? 0) - width) < 1 ? was : { ...was, [pos]: width }))
            }
            name={names[player]!}
            count={table.handCounts[player]!}
            active={view.phase === 'playing' && view.current === player}
            offline={offline[player]!}
            bot={bots[player]!}
            passed={passed?.seat === player}
            revealed={table.revealedHands?.[player] ?? null}
            winner={counted && !replayed && marked.has(player)}
            voice={voices[player] ?? null}
            onSilence={() => voice?.toggleSilence(player)}
            bubble={bubbles[player] ?? null}
            clock={clockFor(player)}
            onLongPress={!bots[player] ? () => hostKick(player, names[player]!) : undefined}
            onPeek={rv.watching && rv.peek?.seat !== player ? () => askPeek(player) : undefined}
          />
        ))}
        {view.mode === 'draw2' && (
          <View style={styles.boneyard}>
            <TileImage back width={12} />
            <Text style={styles.boneyardText}>{table.boneyardCount}</Text>
          </View>
        )}
        {rv.watchers.length > 0 && (
          <View style={styles.watchStrip}>
            <Text style={styles.watchText} numberOfLines={2}>
              👁 {rv.watchers.map((w) => (w.isYou ? 'You' : w.name)).join(', ')}
            </Text>
            {rv.watchers.map((w) =>
              bubbles[w.slot] ? (
                <Text key={w.slot} style={styles.watchBubble}>
                  {w.name}: {bubbles[w.slot]!.text}
                </Text>
              ) : null,
            )}
          </View>
        )}
      </View>

      {/* You: reactions, what's going on, your hand. */}
      <View
        style={[styles.me, wide && styles.meWide, myTurn && styles.meActive, !lite && styles.meShadow, { paddingBottom: Math.max(insets.bottom, wide ? 3 : 8) }]}
        onLayout={(e) => setMeH(e.nativeEvent.layout.height)}
      >
        <Texture source={TEX.walnut} />
        {/* Reactions: a round button on the edge between the table and your hand, like the website's. */}
        <Pressable
          onPress={() => setPalette(true)}
          style={({ pressed }) => [styles.reactBtn, wide && styles.reactBtnWide, !lite && styles.reactBtnShadow, pressed && { transform: [{ scale: 1.08 }] }]}
          accessibilityLabel="Send a reaction"
        >
          <Text style={[styles.reactBtnText, wide && { fontSize: 17 }]}>😊</Text>
        </Pressable>
        {/* Voice chat: beside the reaction button, on the same edge. */}
        {voice?.supported && <VoiceButtons v={voice} slot={mySlot(rv)} small={wide} style={[styles.voiceBtns, wide && styles.voiceBtnsWide]} />}
        {bubbles[me] && (
          <View style={styles.meBubble} pointerEvents="none">
            <Text style={styles.bubbleText}>{bubbles[me].text}</Text>
          </View>
        )}
        {!watching && rv.peekRequests.length > 0 && (
          <PeekAsk key={rv.peekRequests[0]!.slot} name={rv.peekRequests[0]!.name} onAnswer={(allow) => void room.peekAnswer(rv.peekRequests[0]!.slot, allow)} />
        )}
        {roundOver && counted && (
          <View style={styles.roundPop}>
            <RoundCard
              view={view}
              names={names}
              sideLabel={sideLabel}
              teams={teams}
              waiting={waiting}
              waitingFor={waitingFor}
              onNext={room.ready}
              onLobby={rv.isHost && !practice ? () => void run(room.lobby()) : undefined}
              onStartNow={rv.isHost && !practice ? () => void run(room.again()) : undefined}
              onQuit={onQuit}
              bots={bots}
              onTakeSeat={onTakeSeat}
              replaying={replayed !== null}
            />
            {replaySteps > 0 && (goStep || replayed) && (
              <View style={styles.replayBar}>
                {goStep && <Btn small title="◀" onPress={() => goStep(shownStep - 1)} disabled={shownStep === 0} />}
                <Text style={styles.replayText} numberOfLines={2}>
                  {shownStep === 0 ? 'The deal' : `Move ${shownStep} of ${replaySteps}`}
                  {stepAction ? ` · ${describeStep(stepAction, names)}` : ''}
                </Text>
                {goStep && <Btn small title="▶" onPress={() => goStep(shownStep + 1)} disabled={shownStep >= replaySteps} />}
              </View>
            )}
          </View>
        )}
        {watching && (
          <View style={styles.watchBar}>
            <Text style={styles.watchBarText}>
              👁 You’re watching
              {rv.peek ? (rv.peek.asking ? ` · asking ${names[rv.peek.seat]}…` : ` · ${names[rv.peek.seat]}'s tiles`) : ''}
            </Text>
            {rv.peek && <LinkBtn title="Stop" onPress={() => void room.peekStop()} />}
            {onTakeSeat &&
              !roundOver &&
              bots.map((isBot, seat) => (isBot ? <Btn key={seat} small title={`Play for ${names[seat]}`} onPress={() => onTakeSeat(seat)} /> : null))}
          </View>
        )}
        <View style={[styles.meBar, wide && styles.meBarWide, voice?.supported && { paddingRight: (wide ? 46 : 52) + (voice.joined ? (wide ? 70 : 84) : wide ? 40 : 48) }]}>
          <View style={[styles.row, { flexShrink: 1 }]}>
            {roundOver && view.roundResult!.winner === me && <Text style={styles.star}>★ </Text>}
            {/* Sideways there's no room for your name: what's going on sits here instead. */}
            {wide ? (
              <Text style={[styles.status, { marginTop: 0 }]} numberOfLines={1}>
                {!roundOver && rv.log.length > 0 && !myTurn ? rv.log[rv.log.length - 1]!.text : status}
              </Text>
            ) : (
              <Text style={styles.meName} numberOfLines={1}>
                {names[me]}
              </Text>
            )}
            {watching && bots[me] && <Tag text="bot" dim />}
            {rv.watching && rv.peek?.seat !== me && (
              <Pressable onPress={() => askPeek(me)} hitSlop={8} style={{ marginLeft: 6 }}>
                <Text style={styles.eye}>👁</Text>
              </Pressable>
            )}
          </View>
          <View style={[styles.row, { gap: 8 }]}>
            {!watching && rv.peekers.length > 0 && <PeekEye peekers={rv.peekers} onStop={(slot) => void room.peekStop(slot)} />}
            {passed?.seat === me && <Text style={styles.passMe}>Pass</Text>}
            {myTurn && view.canDraw && <Btn small primary title="Draw" onPress={() => void act({ type: 'draw', player: me })} />}
          </View>
        </View>
        {!wide && (
          <Text style={styles.status} numberOfLines={1}>
            {!roundOver && rv.log.length > 0 && !myTurn ? rv.log[rv.log.length - 1]!.text : status}
          </Text>
        )}
        <View style={[styles.timerTrack, wide && styles.timerTrackWide]}>
          {myTurn && clockFor(me) && <Countdown key={clockFor(me)!.key} total={clockFor(me)!.total} left={clockFor(me)!.left} />}
        </View>
        <View
          ref={handBox}
          style={[styles.hand, wide && styles.handWide, !lite && styles.handShadow, { minHeight: tileW * 2 + (wide ? 7 : 18) }]}
          onLayout={measureHand}
        >
          {watching &&
            !roundOver &&
            hand.length === 0 &&
            Array.from({ length: view.handCounts[me] ?? 0 }, (_, i) => <TileImage key={i} back width={tileW} />)}
          {hand.map((t, i) => {
            const key = tileKey(t);
            const playable = myTurn && movesFor(t).length > 0;
            // While a tile is dragged over your hand, the tiles between its old and new spot slide over.
            const from = drag ? hand.findIndex((h) => tileKey(h) === drag.key) : -1;
            const to = drag?.insertAt ?? null;
            const step = tileW + HAND_GAP;
            const shift =
              from === -1 || to === null ? 0 : to > from && i > from && i <= to ? -step : to < from && i >= to && i < from ? step : 0;
            return (
              <HandTile
                key={key}
                tile={t}
                face={held(t)}
                width={tileW}
                playable={playable}
                dim={myTurn && !playable}
                selected={selected === key}
                lifted={drag?.key === key || glide?.key === key}
                shift={shift}
                settling={settling}
                flipId={flipping?.key === key ? flipping.id : 0}
                gestures={gestureRef}
              />
            );
          })}
          {roundOver && (
            <Text style={[styles.pips, counted && !replayed && marked.has(me) && { color: C.brassHi }]}>
              {counted && !replayed && marked.has(me) ? '★ ' : ''}
              {hand.length === 0 ? 'out!' : handPips(hand)}
            </Text>
          )}
        </View>
      </View>

      {(drag ?? glide) && (
        <Animated.View pointerEvents="none" style={[styles.dragTile, { transform: dragPos.getTranslateTransform() }]}>
          <FlipFace
            face={held((drag ?? glide)!.tile)}
            width={tileW * 1.15}
            flipId={drag && flipping?.key === drag.key ? flipping.id : 0}
          />
        </Animated.View>
      )}

      <Modal visible={palette} transparent animationType="fade" onRequestClose={() => setPalette(false)}>
        <Pressable
          style={[styles.paletteBackdrop, { paddingBottom: meH + (wide ? 22 : 28), paddingRight: 10 + insets.right }]}
          onPress={() => setPalette(false)}
        >
          <View style={styles.palette}>
            {REACTIONS.map((r) => (
              <Pressable
                key={r}
                onPress={() => {
                  room.react(r);
                  setPalette(false);
                }}
                style={({ pressed }) => [r.length <= 2 ? styles.reactEmoji : styles.reactPhrase, pressed && { opacity: 0.6 }]}
              >
                <Text style={r.length <= 2 ? { fontSize: 24 } : styles.reactPhraseText}>{r}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
      <Modal visible={sheet} transparent animationType="fade" onRequestClose={() => setSheet(false)}>
        <Pressable style={styles.backdrop} onPress={() => setSheet(false)}>
          <ScoreSheet view={view} sideLabel={sideLabel} roomCode={rv.code} onClose={() => setSheet(false)} />
        </Pressable>
      </Modal>
    </View>
  );
}

/** A tile in your hand: tap it, hold it (it turns end over end), or drag it. */
const HandTile = memo(function HandTile({
  tile,
  face,
  width,
  playable,
  dim,
  selected,
  lifted,
  shift,
  settling,
  flipId,
  gestures,
}: {
  tile: Tile;
  face: Tile;
  width: number;
  playable: boolean;
  dim: boolean;
  selected: boolean;
  lifted: boolean;
  /** Slid aside (points) to open a spot for the tile being dragged. */
  shift: number;
  /** Just rearranged: take the new spot at once, no sliding. */
  settling: boolean;
  flipId: number;
  gestures: RefObject<{
    down(t: Tile, e: GestureResponderEvent): void;
    move(g: PanResponderGestureState): void;
    up(g: PanResponderGestureState): void;
    cancel(): void;
  }>;
}) {
  const tileRef = useRef(tile);
  tileRef.current = tile;
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => gestures.current.down(tileRef.current, e),
      onPanResponderMove: (_, g) => gestures.current.move(g),
      onPanResponderRelease: (_, g) => gestures.current.up(g),
      onPanResponderTerminate: () => gestures.current.cancel(),
    }),
  ).current;
  const slide = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    if (settling) {
      slide.setValue(shift);
      return;
    }
    const anim = Animated.timing(slide, { toValue: shift, duration: 200, easing: Easing.bezier(0.2, 0.8, 0.3, 1), useNativeDriver: NATIVE });
    anim.start();
    return () => anim.stop();
  }, [shift, settling, slide]);
  return (
    <Animated.View
      {...responder.panHandlers}
      style={[
        styles.handTile,
        // One transform: the slide aside, plus the lift of a playable or chosen tile.
        { width, height: width * 2, transform: [{ translateX: slide }, { translateY: selected ? -12 : playable ? -6 : 0 }] },
        selected && styles.selectedTile,
        dim && { opacity: 0.5 },
        // The tile in your fingers leaves an empty spot, not a faded copy.
        lifted && { opacity: 0 },
      ]}
    >
      <FlipFace face={face} width={width} flipId={flipId} />
    </Animated.View>
  );
});

/** The tile's face; when `flipId` changes it spins half a turn on the spot (its ends were just swapped). */
function FlipFace({ face, width, flipId }: { face: Tile; width: number; flipId: number }) {
  const spin = useState(() => new Animated.Value(1))[0];
  useEffect(() => {
    if (!flipId) return;
    spin.setValue(0);
    Animated.timing(spin, {
      toValue: 1,
      duration: 360,
      easing: Easing.bezier(0.3, 0.9, 0.35, 1.08),
      useNativeDriver: NATIVE,
    }).start();
  }, [flipId, spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['-180deg', '0deg'] });
  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <TileImage top={face[0]} bottom={face[1]} width={width} />
    </Animated.View>
  );
}

/** A bar that runs down with the turn clock. */
function Countdown({ total, left, thin }: { total: number; left: number; thin?: boolean }) {
  const k = useRef(new Animated.Value(Math.max(0, Math.min(1, left / total)))).current;
  useEffect(() => {
    const a = Animated.timing(k, { toValue: 0, duration: Math.max(0, left), easing: Easing.linear, useNativeDriver: NATIVE });
    a.start();
    return () => a.stop();
  }, [k, left]);
  return (
    <View style={[styles.countTrack, thin && { height: 3 }]}>
      <Animated.View style={[styles.countFill, { transform: [{ scaleX: k }] }]} />
    </View>
  );
}

/**
 * Another player, the way the website shows them on a phone: a small name box and their tiles
 * face down (standing in a row at the top, lying in a column at the sides), the count beside them.
 * Once the round is over the tiles turn face up.
 */
function Seat({
  pos,
  voice,
  onSilence,
  onWidth,
  wide,
  roundOver,
  name,
  count,
  active,
  offline,
  bot,
  passed,
  revealed,
  winner,
  bubble,
  clock,
  onLongPress,
  onPeek,
}: {
  pos: 'top' | 'left' | 'right';
  /** Their voice chat: a mic on the plate (tap: mute them for you), lit while they talk. */
  voice: SeatVoice | null;
  onSilence: () => void;
  /** Told how wide this player's plate is (the side players: the board keeps clear of them). */
  onWidth?: (width: number) => void;
  /** Sideways: the players sit over the board's edges, the two sides staggered (right high, left low). */
  wide: boolean;
  /** Between rounds the left player moves up, out of the way of the bar for stepping back. */
  roundOver: boolean;
  name: string;
  count: number;
  active: boolean;
  offline: boolean;
  bot: boolean;
  passed: boolean;
  revealed: Tile[] | null;
  winner: boolean;
  bubble: Bubble | null;
  clock: { key: string; total: number; left: number } | null;
  onLongPress?: () => void;
  onPeek?: () => void;
}) {
  const side = pos !== 'top';
  const place = wide
    ? pos === 'top'
      ? styles.seatTopWide
      : pos === 'left'
        ? [styles.seatLeftWide, roundOver && { bottom: 30 }]
        : styles.seatRightWide
    : pos === 'top'
      ? styles.seatTop
      : pos === 'left'
        ? styles.seatLeft
        : styles.seatRight;
  const tiles: (Tile | null)[] = revealed ?? Array.from({ length: count }, () => null);
  const shown = revealed ? handPips(revealed) : count;
  return (
    <View style={place} pointerEvents="box-none">
      {/* Only the player is measured, not a "Pass" or reaction bubble: a wide one would change the
          room the board keeps clear, and the line would be laid out again mid-round. */}
      <View
        style={[styles.seat, wide && styles.seatWide, side ? styles.seatColumn : styles.seatRow, offline && { opacity: 0.55 }]}
        onLayout={onWidth && ((e) => onWidth(Math.round(e.nativeEvent.layout.width)))}
      >
        <Pressable onLongPress={onLongPress} delayLongPress={500} style={[styles.plate, wide && styles.plateWide, active && styles.plateActive, winner && styles.plateWinner, voice?.speaking && !voice.silenced && styles.plateTalking]}>
          {/* Sideways, like the website: smaller, and the player across has their name beside the tags. */}
          <View style={wide && !side ? styles.plateInline : styles.plateStack}>
            <Text style={[styles.plateName, wide && styles.plateNameWide]} numberOfLines={1}>
              {winner ? '★ ' : ''}
              {name}
            </Text>
            <View style={[styles.row, { gap: wide ? 3 : 4, minHeight: wide ? 12 : 16 }]}>
              {bot && <Tag text="bot" dim small={wide} />}
              {offline && <Text style={styles.offline}>offline</Text>}
              {active && <Text style={styles.thinking}>···</Text>}
              {voice && <SeatMic voice={voice} onToggle={onSilence} small={wide} />}
              {onPeek && (
                <Pressable onPress={onPeek} hitSlop={10}>
                  <Text style={styles.eye}>👁</Text>
                </Pressable>
              )}
            </View>
          </View>
          {clock && <Countdown key={clock.key} total={clock.total} left={clock.left} thin />}
        </Pressable>
        {revealed && revealed.length === 0 ? (
          <Text style={styles.out}>out!</Text>
        ) : (
          <TileRow tiles={tiles} size={wide ? (revealed ? 20 : 17) : side ? 24 : 22} flat={side} gap={wide && side ? 2 : 3} />
        )}
        {!(revealed && revealed.length === 0) && <Text style={[styles.count, revealed && styles.seatPips, wide && styles.countWide]}>{shown}</Text>}
      </View>
      {passed && <Text style={styles.passBubble}>Pass</Text>}
      {bubble && (
        <View style={styles.bubble} pointerEvents="none">
          <Text style={styles.bubbleText}>{bubble.text}</Text>
        </View>
      )}
    </View>
  );
}

/** A watcher asks to see your tiles: yes or no, before the server's clock runs out. */
function PeekAsk({ name, onAnswer }: { name: string; onAnswer: (allow: boolean) => void }) {
  return (
    <View style={styles.peekAsk}>
      <Text style={styles.peekText}>👁 {name} wants to watch your tiles</Text>
      <View style={[styles.row, { gap: 8, marginTop: 6 }]}>
        <Btn small title="No" onPress={() => onAnswer(false)} />
        <Btn small primary title="Allow" onPress={() => onAnswer(true)} />
      </View>
      <Countdown total={PEEK_ASK_MS} left={PEEK_ASK_MS} thin />
    </View>
  );
}

/** Watchers who see your tiles: tap to stop one. */
function PeekEye({ peekers, onStop }: { peekers: { slot: number; name: string }[]; onStop: (slot: number) => void }) {
  return (
    <Pressable
      style={styles.peekEye}
      onPress={() =>
        confirm({
          title: 'Watching your tiles',
          message: peekers.map((p) => p.name).join(', '),
          cancel: 'OK',
          choices: peekers.map((p) => ({ text: `Stop ${p.name}`, onPress: () => onStop(p.slot) })),
        })
      }
    >
      <Text style={styles.peekEyeText}>👁 {peekers.length === 1 ? peekers[0]!.name : peekers.length}</Text>
    </Pressable>
  );
}

/** Animations run on the phone's own animation thread; the browser copy has none. */
const NATIVE = Platform.OS !== 'web';
/** The table's walnut rim, as wide as the website's on a phone. */
const RIM = 6;
const STUD = 6;
const STUD_AT = 5 - STUD / 2;
const STUDS = [
  { top: STUD_AT, left: STUD_AT },
  { top: STUD_AT, right: STUD_AT },
  { bottom: STUD_AT, left: STUD_AT },
  { bottom: STUD_AT, right: STUD_AT },
];

const styles = StyleSheet.create({
  game: { flex: 1, userSelect: 'none' },
  row: { flexDirection: 'row', alignItems: 'center' },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingBottom: 6,
    backgroundColor: C.walnut2,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(216,180,106,0.45)',
    zIndex: 2,
  },
  topbarShadow: { boxShadow: 'inset 0 -4px 6px rgba(0,0,0,0.3), 0 4px 14px rgba(0,0,0,0.45)' },
  topbarWide: { paddingBottom: 2, paddingHorizontal: 10 },
  back: { color: C.brassHi, fontSize: 22, lineHeight: 26, fontWeight: '600' },
  iconBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  liteOn: { backgroundColor: 'rgba(216,180,106,0.28)', borderWidth: 1.5, borderColor: C.brassHi },
  bolt: { fontSize: 15 },
  boltOff: { opacity: 0.45 },
  boltSlash: {
    position: 'absolute',
    width: 21,
    height: 2,
    borderRadius: 1,
    backgroundColor: C.creamDim,
    transform: [{ rotate: '-45deg' }],
  },
  scores: { flexDirection: 'row', gap: 4 },
  // A score chip, the website's: the name small and uppercase, the number in the serif beside it.
  score: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.3)',
    maxWidth: 110,
  },
  scoreShadow: { boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.4)' },
  scoreWide: { paddingVertical: 0, paddingHorizontal: 7 },
  scoreNameWide: { fontSize: 10 },
  scoreValueWide: { fontSize: 16 },
  scoreName: { color: C.creamDim, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.9, flexShrink: 1 },
  scoreValue: { color: C.brassHi, fontSize: 19, fontFamily: F.serif },
  table: {
    flex: 1,
    margin: 6,
    borderRadius: 14 + RIM,
    backgroundColor: C.felt2,
    overflow: 'hidden',
  },
  tableShadow: { boxShadow: '0 0 0 1px #140b05, 0 10px 24px rgba(0,0,0,0.55)' },
  tableWide: { marginVertical: 2, marginHorizontal: 6, borderRadius: 14 },
  feltEdge: {
    position: 'absolute',
    top: RIM,
    left: RIM,
    right: RIM,
    bottom: RIM,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(216,180,106,0.55)',
  },
  feltEdgeShadow: { boxShadow: 'inset 0 6px 24px rgba(0,0,0,0.55)' },
  feltEdgeWide: { top: 0, left: 0, right: 0, bottom: 0, borderWidth: 1, borderColor: 'rgba(216,180,106,0.35)' },
  stud: {
    position: 'absolute',
    width: STUD,
    height: STUD,
    borderRadius: STUD / 2,
    backgroundColor: '#d9b46a',
    borderWidth: 1,
    borderColor: '#6b4a18',
  },
  // The board takes the whole table, below the top player's strip; the side players sit over its edges.
  boardArea: { position: 'absolute', top: 66 + RIM, bottom: 4 + RIM, left: 2 + RIM, right: 2 + RIM },
  seatTop: { position: 'absolute', top: 3 + RIM, left: 0, right: 0, alignItems: 'center' },
  seatLeft: { position: 'absolute', left: 2 + RIM, top: 66 + RIM, bottom: 4 + RIM, justifyContent: 'center', alignItems: 'flex-start' },
  seatRight: { position: 'absolute', right: 2 + RIM, top: 66 + RIM, bottom: 4 + RIM, justifyContent: 'center', alignItems: 'flex-end' },
  // Sideways: the board takes the whole table, with only a little room kept under the player across.
  boardAreaWide: { position: 'absolute', top: 22, bottom: 0, left: 0, right: 0 },
  seatTopWide: { position: 'absolute', top: 4, left: 0, right: 0, alignItems: 'center' },
  seatLeftWide: { position: 'absolute', left: 6, bottom: 6, alignItems: 'flex-start' },
  seatRightWide: { position: 'absolute', right: 6, top: 6, alignItems: 'flex-end' },
  seat: {
    alignItems: 'center',
    gap: 4,
    padding: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(12,28,20,0.6)',
  },
  seatRow: { flexDirection: 'row' },
  seatColumn: { flexDirection: 'column' },
  plate: {
    width: 62,
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderRadius: 8,
    paddingHorizontal: 4,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
  },
  plateActive: { borderColor: C.brassHi, borderWidth: 2 },
  // Sideways: the website's slimmer plates and players.
  seatWide: { padding: 3, gap: 3, backgroundColor: 'rgba(12,28,20,0.55)' },
  plateWide: { width: 'auto', minWidth: 46, paddingHorizontal: 6, paddingVertical: 1 },
  plateStack: { alignItems: 'center' },
  plateInline: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  plateNameWide: { fontSize: 11.5, maxWidth: 90 },
  countWide: { fontSize: 11 },
  plateWinner: { borderColor: C.brassHi },
  plateTalking: { borderColor: 'rgba(143,220,156,0.85)' },
  plateName: { color: C.cream, fontWeight: '700', fontSize: 12, maxWidth: 56 },
  offline: { color: C.danger, fontSize: 10 },
  count: { color: C.creamDim, fontSize: 12, fontWeight: '600' },
  thinking: { color: C.brassHi, fontWeight: '900' },
  revealed: { flexDirection: 'row', flexWrap: 'wrap', gap: 2, marginTop: 4, alignItems: 'center', maxWidth: 110 },
  out: { color: C.ok, fontWeight: '700' },
  seatPips: { color: C.brassHi, fontFamily: F.serif, fontSize: 15, marginLeft: 4 },
  star: { color: C.brassHi, fontWeight: '900' },
  passBubble: {
    marginTop: 4,
    color: C.walnut0,
    backgroundColor: C.creamDim,
    borderRadius: 8,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 2,
    fontFamily: F.serif,
  },
  bubble: {
    marginTop: 4,
    backgroundColor: C.cream,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: 170,
  },
  bubbleText: { color: C.walnut0, fontWeight: '600' },
  boneyard: { position: 'absolute', right: 8 + RIM, bottom: 8 + RIM, flexDirection: 'row', alignItems: 'center', gap: 4 },
  boneyardText: { color: C.creamDim, fontWeight: '700' },
  watchStrip: { position: 'absolute', left: 6 + RIM, bottom: 6 + RIM, maxWidth: '60%' },
  watchText: { color: 'rgba(244,234,211,0.6)', fontSize: 11 },
  watchBubble: { color: C.cream, fontSize: 12 },
  me: {
    paddingHorizontal: 8,
    paddingTop: 6,
    backgroundColor: C.walnut2,
    borderTopWidth: 2,
    borderTopColor: 'rgba(216,180,106,0.45)',
  },
  meShadow: { boxShadow: 'inset 0 1px 0 rgba(255,228,180,0.28), 0 -6px 18px rgba(0,0,0,0.45)' },
  meWide: { paddingTop: 0, paddingHorizontal: 10 },
  meActive: { borderTopColor: C.brass },
  meBubble: {
    position: 'absolute',
    bottom: '100%',
    alignSelf: 'center',
    backgroundColor: C.cream,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 6,
    zIndex: 5,
  },
  // Room on the right for the round emoji button that sits over the edge.
  meBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 34, paddingRight: 52 },
  meBarWide: { minHeight: 20, paddingRight: 46 },
  meName: { color: C.cream, fontFamily: F.serif, fontSize: 17, flexShrink: 1 },
  eye: { fontSize: 15 },
  passMe: { color: C.walnut0, backgroundColor: C.creamDim, borderRadius: 8, overflow: 'hidden', paddingHorizontal: 8, fontWeight: '700' },
  reactBtn: {
    position: 'absolute',
    right: 12,
    top: -21,
    zIndex: 6,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.walnut3,
    borderWidth: 1,
    borderColor: C.brass,
  },
  // Left of the emoji button: hang up, then your mic nearest the emoji.
  voiceBtns: { position: 'absolute', right: 62, top: -21, zIndex: 6, height: 42 },
  voiceBtnsWide: { right: 52, top: -17, height: 34 },
  reactBtnShadow: { boxShadow: '0 4px 12px rgba(0,0,0,0.5)' },
  reactBtnWide: { width: 34, height: 34, borderRadius: 17, top: -17 },
  reactBtnText: { fontSize: 21 },
  status: { color: C.creamDim, fontSize: 13, marginTop: 2 },
  timerTrack: { height: 4, marginVertical: 4 },
  timerTrackWide: { height: 3, marginTop: 1, marginBottom: 2 },
  countTrack: { height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.3)', overflow: 'hidden', marginTop: 3 },
  countFill: { flex: 1, backgroundColor: C.brass, transformOrigin: 'left' },
  // Your tiles lie in a little felt tray set into the wood.
  hand: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    gap: HAND_GAP,
    paddingTop: 12,
    paddingBottom: 6,
    paddingHorizontal: 8,
    borderRadius: 14,
    backgroundColor: '#0a2d1f',
  },
  handShadow: { boxShadow: 'inset 0 3px 8px rgba(0,0,0,0.6), 0 1px 0 rgba(255,220,170,0.12)' },
  handWide: { paddingTop: 3, paddingBottom: 2, paddingHorizontal: 6, alignSelf: 'center', minWidth: 300 },
  handTile: { borderRadius: 6 },
  selectedTile: { borderWidth: 2, borderColor: C.brassHi, borderRadius: 7 },
  pips: { color: C.cream, fontFamily: F.serif, fontSize: 20, marginLeft: 8, alignSelf: 'center' },
  dragTile: { position: 'absolute', left: 0, top: 0, zIndex: 50, elevation: 10 },
  // Above your hand, clear of the emoji button sitting on the edge.
  roundPop: { position: 'absolute', left: 8, right: 8, bottom: '100%', marginBottom: 28, zIndex: 10 },
  replayBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    backgroundColor: 'rgba(26,15,8,0.92)',
    borderRadius: 12,
    padding: 6,
  },
  replayText: { flex: 1, color: C.cream, fontSize: 13, textAlign: 'center' },
  watchBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 4 },
  watchBarText: { color: C.creamDim, fontSize: 13 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 16 },
  // The emoji palette opens just above its button, like the website's.
  paletteBackdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'flex-end' },
  palette: {
    width: 300,
    maxWidth: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    backgroundColor: C.walnut2,
    borderRadius: 16,
    padding: 10,
    borderWidth: 1,
    borderColor: C.brass,
    boxShadow: '0 14px 30px rgba(0,0,0,0.55)',
  },
  reactEmoji: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.3)',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  reactPhrase: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.3)',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  reactPhraseText: { color: C.cream, fontSize: 14, fontWeight: '600' },
  peekAsk: {
    position: 'absolute',
    bottom: '100%',
    left: 8,
    right: 64,
    marginBottom: 8,
    backgroundColor: 'rgba(26,15,8,0.95)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.brass,
    padding: 10,
    zIndex: 12,
  },
  peekText: { color: C.cream, fontWeight: '600' },
  peekEye: { borderRadius: 10, backgroundColor: 'rgba(216,180,106,0.2)', paddingHorizontal: 8, paddingVertical: 3 },
  peekEyeText: { color: C.brassHi, fontWeight: '700', fontSize: 12 },
});
