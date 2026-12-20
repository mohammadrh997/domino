import { memo, useEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from 'react';
import {
  Alert,
  Animated,
  Easing,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { Board, type BoardApi, type Ghost } from './Board';
import type { RoomApi } from './net';
import { RoundCard, ScoreSheet } from './RoundCard';
import { sfx, useMuted } from './sound';
import { TileImage } from './Tile';
import { C } from './theme';
import { Btn, LinkBtn, Tag } from './ui';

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

export function GameScreen({ room, view: rv, onError }: { room: RoomApi; view: RoomView; onError: (e: string) => void }) {
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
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

  // Someone else slammed their tile down.
  const lastSlam = useRef(0);
  useEffect(() => {
    if (!room.slam) return;
    const now = Date.now();
    if (now - lastSlam.current < 400) return;
    lastSlam.current = now;
    setTimeout(() => sfx.slam(), 300);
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
  const [drag, setDrag] = useState<{ key: string; tile: Tile; hot: End | null } | null>(null);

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
  const tileW = Math.min(46, (screenW - 16 - HAND_GAP * Math.max(0, hand.length - 1)) / Math.max(hand.length, 7));
  const board = useRef<BoardApi>(null);
  const handBox = useRef<ComponentRef<typeof View>>(null);
  const handRect = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const measureHand = () => handBox.current?.measureInWindow((x, y, w, h) => (handRect.current = { x, y, w, h }));
  const press = useRef<{ key: string; tile: Tile; dragging: boolean; held?: boolean } | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stillAt = useRef({ x: 0, y: 0 });
  const pointer = useRef({ x: 0, y: 0 });
  const trail = useRef<{ t: number; y: number }[]>([]);
  const dragPos = useRef(new Animated.ValueXY()).current;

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
  }, [view.round, handKeys]); // eslint-disable-line react-hooks/exhaustive-deps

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
        setDrag({ key: p.key, tile: p.tile, hot: null });
      }
      // Lifted: moving it about never turns it; resting over your hand does, after a moment.
      if (Math.hypot(g.moveX - stillAt.current.x, g.moveY - stillAt.current.y) > STILL_PX) {
        stillAt.current = { x: g.moveX, y: g.moveY };
        clearTimeout(holdTimer.current);
        if (overHand()) startHold(p.key);
      }
      dragPos.setValue({ x: g.moveX - tileW / 2, y: g.moveY - tileW * 1.4 });
      const onHand = handSlot(g.moveX, g.moveY, p.key) !== null;
      const hot = !onHand && myTurn && movesFor(p.tile).length > 0 ? (board.current?.dropTarget(g.moveX, g.moveY) ?? null) : null;
      setDrag((d) => (d && d.key === p.key && d.hot === hot ? d : { key: p.key, tile: p.tile, hot }));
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
        setSelected(null);
        sfx.count();
        return;
      }
      const moves = myTurn ? movesFor(p.tile) : [];
      const hot = board.current?.dropTarget(g.moveX, g.moveY) ?? null;
      const end = hot && moves.some((m) => m.end === hot) ? hot : null;
      if (end) {
        const power = slamPower(trail.current, g.moveY, Date.now());
        if (power) setTimeout(() => sfx.slam(), 120);
        void act({ type: 'play', player: me, tile: p.tile, end }, power || undefined);
        return;
      }
      setSelected(null);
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
  const around: { player: number; pos: 'top' | 'left' | 'right' }[] =
    players === 2
      ? [{ player: (me + 1) % 2, pos: 'top' }]
      : [
          { player: (me + 1) % 4, pos: 'right' },
          { player: (me + 2) % 4, pos: 'top' },
          { player: (me + 3) % 4, pos: 'left' },
        ];

  const onQuit = () => {
    if (rv.watching) return room.leave();
    Alert.alert('Leave this game?', 'A bot will play your tiles.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: room.leave },
    ]);
  };
  const onWatch = () =>
    Alert.alert('Watch instead?', 'A bot will play your tiles, and anyone watching can take your seat.', [
      { text: 'Keep playing', style: 'cancel' },
      { text: 'Watch', onPress: () => void run(room.watch()) },
    ]);
  const onTakeSeat = rv.watching ? (seat: number) => void run(room.seat(seat)) : undefined;
  const hostKick = (slot: number, name: string) =>
    rv.isHost &&
    Alert.alert(`Remove ${name}?`, 'They can come back with the code.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void run(room.kick(slot)) },
    ]);
  const askPeek = (seat: number) => {
    const bot = bots[seat];
    Alert.alert(bot ? `Watch ${names[seat]}'s tiles?` : `Ask to watch ${names[seat]}'s tiles?`, bot ? undefined : 'They can say yes or no.', [
      { text: 'Cancel', style: 'cancel' },
      { text: bot ? 'Watch' : 'Ask', onPress: () => void run(room.peekAsk(seat)) },
    ]);
  };

  const waiting = rv.watching || (rv.you !== null && rv.ready.includes(rv.you));
  const waitingFor = rv.seats.filter((s) => s.kind === 'human' && s.connected && !rv.ready.includes(s.seat)).map((s) => (s.isYou ? 'you' : s.name));

  const clockFor = (player: number) =>
    view.phase === 'playing' && view.current === player && rv.turnTotalMs && rv.turnRemainingMs !== null
      ? { key: `${turnKey}:${rv.turnTotalMs}`, total: rv.turnTotalMs, left: rv.turnRemainingMs }
      : null;

  return (
    <View style={[styles.game, { paddingTop: insets.top }]}>
      {/* Top bar: leave, scores, room and round, sound. */}
      <View style={styles.topbar}>
        <View style={styles.row}>
          <LinkBtn title="← Leave" onPress={onQuit} />
          {!rv.watching && <LinkBtn title="👁" onPress={onWatch} style={{ marginLeft: 14 }} />}
        </View>
        <Pressable style={styles.scores} onPress={() => setSheet(true)}>
          {[view.yourTeam, 1 - view.yourTeam].map((side) => (
            <View key={side} style={[styles.score, side === view.yourTeam && styles.scoreMine]}>
              <Text style={styles.scoreName} numberOfLines={1}>
                {sideLabel(side)}
              </Text>
              <Text style={styles.scoreValue}>{view.scores[side]}</Text>
            </View>
          ))}
          <View style={styles.score}>
            <Text style={styles.scoreName}>to</Text>
            <Text style={[styles.scoreValue, { color: C.creamDim }]}>{view.targetScore}</Text>
          </View>
        </Pressable>
        <View style={[styles.row, { gap: 10 }]}>
          <Text style={styles.round}>R{view.round}</Text>
          <Pressable onPress={() => setMuted(!muted)} hitSlop={8}>
            <Text style={styles.icon}>{muted ? '🔇' : '🔊'}</Text>
          </Pressable>
        </View>
      </View>

      {/* The table. */}
      <View style={styles.table}>
        <View style={styles.boardArea}>
          <Board line={table.line} ghosts={ghosts} hotEnd={drag?.hot ?? null} onPickEnd={onPickEnd} api={board} />
        </View>
        {around.map(({ player, pos }) => (
          <Seat
            key={player}
            pos={pos}
            name={names[player]!}
            count={table.handCounts[player]!}
            active={view.phase === 'playing' && view.current === player}
            offline={offline[player]!}
            bot={bots[player]!}
            passed={passed?.seat === player}
            revealed={table.revealedHands?.[player] ?? null}
            winner={counted && !replayed && marked.has(player)}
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
      <View style={[styles.me, myTurn && styles.meActive, { paddingBottom: Math.max(insets.bottom, 8) }]}>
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
              onLobby={rv.isHost ? () => void run(room.lobby()) : undefined}
              onStartNow={rv.isHost ? () => void run(room.again()) : undefined}
              onQuit={onQuit}
              bots={bots}
              onTakeSeat={onTakeSeat}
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
              👁 You're watching
              {rv.peek ? (rv.peek.asking ? ` · asking ${names[rv.peek.seat]}…` : ` · ${names[rv.peek.seat]}'s tiles`) : ''}
            </Text>
            {rv.peek && <LinkBtn title="Stop" onPress={() => void room.peekStop()} />}
            {onTakeSeat &&
              !roundOver &&
              bots.map((isBot, seat) => (isBot ? <Btn key={seat} small title={`Play for ${names[seat]}`} onPress={() => onTakeSeat(seat)} /> : null))}
          </View>
        )}
        <View style={styles.meBar}>
          <View style={[styles.row, { flexShrink: 1 }]}>
            {roundOver && view.roundResult!.winner === me && <Text style={styles.star}>★ </Text>}
            <Text style={styles.meName} numberOfLines={1}>
              {names[me]}
            </Text>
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
            <Pressable onPress={() => setPalette(true)} hitSlop={6} style={styles.reactBtn}>
              <Text style={{ fontSize: 20 }}>😊</Text>
            </Pressable>
          </View>
        </View>
        <Text style={styles.status} numberOfLines={1}>
          {!roundOver && rv.log.length > 0 && !myTurn ? rv.log[rv.log.length - 1]!.text : status}
        </Text>
        <View style={styles.timerTrack}>
          {myTurn && clockFor(me) && <Countdown key={clockFor(me)!.key} total={clockFor(me)!.total} left={clockFor(me)!.left} />}
        </View>
        <View ref={handBox} style={[styles.hand, { minHeight: tileW * 2 + 8 }]} onLayout={measureHand}>
          {watching &&
            !roundOver &&
            hand.length === 0 &&
            Array.from({ length: view.handCounts[me] ?? 0 }, (_, i) => <TileImage key={i} back width={tileW} />)}
          {hand.map((t) => {
            const key = tileKey(t);
            const playable = myTurn && movesFor(t).length > 0;
            return (
              <HandTile
                key={key}
                tile={t}
                face={held(t)}
                width={tileW}
                playable={playable}
                dim={myTurn && !playable}
                selected={selected === key}
                lifted={drag?.key === key}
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

      {drag && (
        <Animated.View pointerEvents="none" style={[styles.dragTile, { transform: dragPos.getTranslateTransform() }]}>
          <FlipFace face={held(drag.tile)} width={tileW * 1.15} flipId={flipping?.key === drag.key ? flipping.id : 0} />
        </Animated.View>
      )}

      <Modal visible={palette} transparent animationType="fade" onRequestClose={() => setPalette(false)}>
        <Pressable style={styles.backdrop} onPress={() => setPalette(false)}>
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
                <Text style={r.length <= 2 ? { fontSize: 26 } : styles.reactPhraseText}>{r}</Text>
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
  return (
    <View
      {...responder.panHandlers}
      style={[
        styles.handTile,
        { width, height: width * 2 },
        playable && styles.playable,
        selected && styles.selectedTile,
        dim && { opacity: 0.5 },
        lifted && { opacity: 0.2 },
      ]}
    >
      <FlipFace face={face} width={width} flipId={flipId} />
    </View>
  );
});

/** The tile's face; when `flipId` changes it spins half a turn on the spot (its ends were just swapped). */
function FlipFace({ face, width, flipId }: { face: Tile; width: number; flipId: number }) {
  const spin = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!flipId) return;
    spin.setValue(0);
    Animated.timing(spin, {
      toValue: 1,
      duration: 360,
      easing: Easing.bezier(0.3, 0.9, 0.35, 1.08),
      useNativeDriver: true,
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
    const a = Animated.timing(k, { toValue: 0, duration: Math.max(0, left), easing: Easing.linear, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [k, left]);
  return (
    <View style={[styles.countTrack, thin && { height: 3 }]}>
      <Animated.View style={[styles.countFill, { transform: [{ scaleX: k }] }]} />
    </View>
  );
}

function Seat({
  pos,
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
  const place = pos === 'top' ? styles.seatTop : pos === 'left' ? styles.seatLeft : styles.seatRight;
  return (
    <View style={[styles.seat, place]} pointerEvents="box-none">
      <Pressable onLongPress={onLongPress} delayLongPress={500} style={[styles.plate, active && styles.plateActive, offline && { opacity: 0.55 }]}>
        <View style={styles.row}>
          {winner && <Text style={styles.star}>★ </Text>}
          <Text style={styles.plateName} numberOfLines={1}>
            {name}
          </Text>
          {bot && <Tag text="bot" dim />}
          {onPeek && (
            <Pressable onPress={onPeek} hitSlop={8} style={{ marginLeft: 5 }}>
              <Text style={styles.eye}>👁</Text>
            </Pressable>
          )}
        </View>
        {offline && <Text style={styles.offline}>offline</Text>}
        {revealed ? (
          <View style={styles.revealed}>
            {revealed.length === 0 ? (
              <Text style={styles.out}>out!</Text>
            ) : (
              <>
                {revealed.map((t) => (
                  <TileImage key={tileKey(t)} top={t[0]} bottom={t[1]} width={11} />
                ))}
                <Text style={styles.seatPips}>{handPips(revealed)}</Text>
              </>
            )}
          </View>
        ) : (
          <View style={[styles.row, { marginTop: 3 }]}>
            <TileImage back width={8} />
            <Text style={styles.count}> {count}</Text>
            {active && <Text style={styles.thinking}> ···</Text>}
          </View>
        )}
        {clock && <Countdown key={clock.key} total={clock.total} left={clock.left} thin />}
      </Pressable>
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
        Alert.alert(
          'Watching your tiles',
          peekers.map((p) => p.name).join(', '),
          [...peekers.slice(0, 2).map((p) => ({ text: `Stop ${p.name}`, onPress: () => onStop(p.slot) })), { text: 'OK', style: 'cancel' as const }],
        )
      }
    >
      <Text style={styles.peekEyeText}>👁 {peekers.length === 1 ? peekers[0]!.name : peekers.length}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  game: { flex: 1, backgroundColor: C.walnut1, userSelect: 'none' },
  row: { flexDirection: 'row', alignItems: 'center' },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  scores: { flexDirection: 'row', gap: 4 },
  score: {
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.25)',
    minWidth: 44,
    maxWidth: 96,
  },
  scoreMine: { borderWidth: 1, borderColor: C.brassLo },
  scoreName: { color: C.creamDim, fontSize: 11 },
  scoreValue: { color: C.brassHi, fontSize: 17, fontWeight: '700' },
  round: { color: C.creamDim, fontSize: 13, fontWeight: '600' },
  icon: { fontSize: 18 },
  table: {
    flex: 1,
    marginHorizontal: 6,
    borderRadius: 18,
    backgroundColor: C.felt2,
    borderWidth: 3,
    borderColor: C.walnut3,
    overflow: 'hidden',
  },
  boardArea: { position: 'absolute', top: 58, bottom: 8, left: 6, right: 6 },
  seat: { position: 'absolute', alignItems: 'center' },
  seatTop: { top: 6, left: 0, right: 0 },
  // On a phone the players on your left and right sit in the top corners, so they never cover the line.
  seatLeft: { left: 6, top: 6, maxWidth: '33%', alignItems: 'flex-start' },
  seatRight: { right: 6, top: 6, maxWidth: '33%', alignItems: 'flex-end' },
  plate: {
    backgroundColor: 'rgba(26,15,8,0.82)',
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.3)',
    maxWidth: 118,
  },
  plateActive: { borderColor: C.brassHi, borderWidth: 2 },
  plateName: { color: C.cream, fontWeight: '700', fontSize: 13, flexShrink: 1 },
  offline: { color: C.danger, fontSize: 10 },
  count: { color: C.creamDim, fontSize: 12, fontWeight: '600' },
  thinking: { color: C.brassHi, fontWeight: '900' },
  revealed: { flexDirection: 'row', flexWrap: 'wrap', gap: 2, marginTop: 4, alignItems: 'center', maxWidth: 110 },
  out: { color: C.ok, fontWeight: '700' },
  seatPips: { color: C.brassHi, fontWeight: '700', marginLeft: 4 },
  star: { color: C.brassHi, fontWeight: '900' },
  passBubble: {
    marginTop: 4,
    color: C.walnut0,
    backgroundColor: C.creamDim,
    borderRadius: 8,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 2,
    fontWeight: '700',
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
  boneyard: { position: 'absolute', right: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 4 },
  boneyardText: { color: C.creamDim, fontWeight: '700' },
  watchStrip: { position: 'absolute', left: 8, bottom: 8, maxWidth: '60%' },
  watchText: { color: 'rgba(244,234,211,0.6)', fontSize: 11 },
  watchBubble: { color: C.cream, fontSize: 12 },
  me: {
    paddingHorizontal: 8,
    paddingTop: 6,
    backgroundColor: C.walnut1,
    borderTopWidth: 2,
    borderTopColor: 'transparent',
  },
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
  meBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 34 },
  meName: { color: C.cream, fontWeight: '700', fontSize: 15, flexShrink: 1 },
  eye: { fontSize: 15 },
  passMe: { color: C.walnut0, backgroundColor: C.creamDim, borderRadius: 8, overflow: 'hidden', paddingHorizontal: 8, fontWeight: '700' },
  reactBtn: { padding: 2 },
  status: { color: C.creamDim, fontSize: 13, marginTop: 2 },
  timerTrack: { height: 4, marginVertical: 4 },
  countTrack: { height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.3)', overflow: 'hidden', marginTop: 3 },
  countFill: { flex: 1, backgroundColor: C.brass, transformOrigin: 'left' },
  hand: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-end', gap: HAND_GAP, paddingTop: 6 },
  handTile: { borderRadius: 6 },
  playable: { transform: [{ translateY: -6 }] },
  selectedTile: { transform: [{ translateY: -12 }], borderWidth: 2, borderColor: C.brassHi, borderRadius: 7 },
  pips: { color: C.cream, fontWeight: '800', fontSize: 18, marginLeft: 8, alignSelf: 'center' },
  dragTile: { position: 'absolute', left: 0, top: 0, zIndex: 50, elevation: 10 },
  roundPop: { position: 'absolute', left: 8, right: 8, bottom: '100%', marginBottom: 10, zIndex: 10 },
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
  palette: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: C.walnut1,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
  },
  reactEmoji: { padding: 6 },
  reactPhrase: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: 'rgba(244,234,211,0.12)' },
  reactPhraseText: { color: C.cream, fontSize: 14, fontWeight: '600' },
  peekAsk: {
    position: 'absolute',
    bottom: '100%',
    left: 8,
    right: 8,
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
