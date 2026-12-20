import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyAction,
  botAction,
  BotBanter,
  canPass,
  newGame,
  pickBotNames,
  playerView,
  resolveTimeout,
  slowAfterMs,
  startNextRound,
  type Action,
  type BotLevel,
  type GameState,
  type LogLine,
  type Mode,
  type Reaction,
  type RoomView,
} from '@domino/engine';
import type { RoomApi } from './net';

/**
 * A practice game against bots, run on the phone itself (no server, works offline): the website's
 * practice game, moved over. It hands the game screen the same things a room on the server does, so
 * the game looks and plays the same.
 */

/** In a practice game you always sit in seat 0. */
const HUMAN = 0;
const BOT_PLAY_MS = 850;
/** The first tile of a round waits for the deal. */
const DEAL_MS = 1000;
/** Nothing to play and nothing to draw: you pass on your own after this. */
const AUTO_PASS_MS = 1100;
const BOT_DRAW_MS = 350;
/** What the bots sometimes say back. */
const BOT_REPLIES = ['👍', '😂', '😎', '🔥', 'Nice!', '😮'];

export interface PracticeSettings {
  name: string;
  mode: Mode;
  timer: number;
  bots: BotLevel;
}

let nextLogId = 1;
const ok = async () => ({ ok: true as const });

export function usePractice(settings: PracticeSettings, onQuit: () => void): { room: RoomApi; view: RoomView } {
  const [names] = useState(() => {
    const you = settings.name.trim() || 'You';
    return [you, ...pickBotNames(settings.mode === 'draw2' ? 1 : 3, [you])];
  });
  const [state, setState] = useState<GameState>(() => newGame(settings.mode));
  const stateRef = useRef(state);
  const [log, setLog] = useState<(LogLine & { player: number; kind: string; count: number })[]>([]);
  /** Your turn clock, as it stood when your turn began. */
  const [clock, setClock] = useState<number | null>(null);
  // Looking back through the round's moves; a new round starts at the end again.
  const roundKey = `${state.round}:${state.phase}`;
  const [replay, setReplay] = useState<{ round: string; step: number | null }>({ round: roundKey, step: null });
  const replayStep = replay.round === roundKey ? replay.step : null;
  const [reaction, setReaction] = useState<Reaction | null>(null);
  const replyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(replyTimer.current), []);
  const bots = names.map((_, i) => i !== HUMAN);

  const pushLog = useCallback((player: number, kind: string, text: (count: number) => string) => {
    setLog((prev) => {
      const last = prev[prev.length - 1];
      // Merge a run of draws into one line.
      if (last && kind === 'draw' && last.kind === 'draw' && last.player === player) {
        const count = last.count + 1;
        return [...prev.slice(0, -1), { ...last, count, text: text(count) }];
      }
      return [...prev.slice(-30), { id: nextLogId++, player, kind, count: 1, text: text(1) }];
    });
  }, []);

  const commit = useCallback((next: GameState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const describe = useCallback(
    (action: Action) => {
      const who = names[action.player]!;
      if (action.type === 'play') pushLog(action.player, 'play', () => `${who} played ${action.tile[0]}|${action.tile[1]}`);
      else if (action.type === 'draw') pushLog(action.player, 'draw', (n) => `${who} drew ${n === 1 ? 'a tile' : `${n} tiles`}`);
      else pushLog(action.player, 'pass', () => `${who} passed`);
    },
    [names, pushLog],
  );

  const act = useCallback(
    (action: Action) => {
      try {
        const next = applyAction(stateRef.current, action);
        describe(action);
        commit(next);
        return true;
      } catch {
        return false;
      }
    },
    [commit, describe],
  );

  // Bots take their turns.
  useEffect(() => {
    if (state.phase !== 'playing' || state.current === HUMAN) return;
    const action = botAction(state, Math.random, settings.bots);
    const delay = (action.type === 'draw' ? BOT_DRAW_MS : BOT_PLAY_MS) + (state.line.length === 0 ? DEAL_MS : 0);
    const t = setTimeout(() => act(action), delay);
    return () => clearTimeout(t);
  }, [state, act, settings.bots]);

  // Stuck on your turn: pass for you.
  useEffect(() => {
    if (state.phase !== 'playing' || state.current !== HUMAN || !canPass(state, HUMAN)) return;
    const t = setTimeout(() => act({ type: 'pass', player: HUMAN }), AUTO_PASS_MS);
    return () => clearTimeout(t);
  }, [state, act]);

  // Your turn clock. Drawing doesn't restart it: it's one clock per turn.
  const turnKey = `${state.round}:${state.line.length}:${state.current}:${state.phase}`;
  useEffect(() => {
    const s = stateRef.current;
    if (!settings.timer || s.phase !== 'playing' || s.current !== HUMAN) {
      setClock(null);
      return;
    }
    const ms = settings.timer * 1000;
    setClock(ms);
    const t = setTimeout(() => {
      const before = stateRef.current;
      if (before.phase !== 'playing' || before.current !== HUMAN) return;
      const after = resolveTimeout(before, Math.random, (x) => botAction(x, Math.random, 'normal'));
      const played = after.line.find((p) => p.order === before.line.length && p.player === HUMAN);
      const drew = after.boneyard.length < before.boneyard.length;
      const what = played ? `played ${played.tile[0]}|${played.tile[1]}` : drew ? 'drew' : 'passed';
      pushLog(HUMAN, 'timeout', () => `Time's up! ${names[HUMAN]} auto-${what}`);
      commit(after);
    }, ms);
    return () => clearTimeout(t);
  }, [turnKey, settings.timer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Now and then a bot says something about a move, or hurries you along.
  const banter = useRef(new BotBanter());
  const say = (line: { seat: number; text: string } | null) => {
    if (!line) return;
    clearTimeout(replyTimer.current);
    replyTimer.current = setTimeout(() => setReaction({ seat: line.seat, text: line.text, id: Date.now() }), 700);
  };
  const before = useRef<GameState>(state);
  useEffect(() => {
    const was = before.current;
    before.current = state;
    // Exactly one move since last time, in the same round: that move is what a bot might talk about.
    if (state.round !== was.round || state.actions.length !== was.actions.length + 1) return;
    say(banter.current.afterAction(was, state, state.actions[state.actions.length - 1]!, bots));
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const s = state;
    if (s.phase !== 'playing' || s.current !== HUMAN || canPass(s, HUMAN)) return;
    const id = setTimeout(() => say(banter.current.slow(s, HUMAN, bots)), slowAfterMs(settings.timer));
    return () => clearTimeout(id);
  }, [turnKey, state.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const react = (text: string) => {
    setReaction({ seat: HUMAN, text, id: Date.now() });
    // Now and then a bot answers.
    clearTimeout(replyTimer.current);
    if (Math.random() < 0.5) {
      const bot = 1 + Math.floor(Math.random() * (names.length - 1));
      const reply = BOT_REPLIES[Math.floor(Math.random() * BOT_REPLIES.length)]!;
      replyTimer.current = setTimeout(() => setReaction({ seat: bot, text: reply, id: Date.now() }), 900 + Math.random() * 700);
    }
  };

  const view = useMemo<RoomView>(
    () => ({
      code: '',
      mode: settings.mode,
      timer: settings.timer,
      bots: settings.bots,
      public: false,
      phase: 'game',
      you: HUMAN,
      watching: false,
      peek: null,
      peekRequests: [],
      peekers: [],
      watchers: [],
      isHost: true,
      seats: names.map((name, i) => ({
        seat: i,
        name,
        kind: i === HUMAN ? 'human' : 'bot',
        connected: true,
        isHost: i === HUMAN,
        isYou: i === HUMAN,
        voice: null,
        hostMuted: false,
      })),
      game: playerView(state, HUMAN),
      turnRemainingMs: clock,
      turnTotalMs: clock,
      ready: [],
      replayStep,
      log: log.slice(-6).map(({ id, text }) => ({ id, text })),
    }),
    [state, clock, replayStep, log, names, settings.mode, settings.timer, settings.bots],
  );

  const room = {
    view,
    status: 'online' as const,
    notice: null,
    clearNotice: () => {},
    create: async () => ({ ok: false as const, error: 'Not in practice' }),
    join: async () => ({ ok: false as const, error: 'Not in practice' }),
    leave: onQuit,
    seat: ok,
    watch: ok,
    kick: ok,
    mute: ok,
    peekAsk: ok,
    peekAnswer: ok,
    peekStop: ok,
    replay: async (step: number | null) => {
      setReplay({ round: roundKey, step });
      return { ok: true as const };
    },
    visibility: ok,
    settings: ok,
    start: ok,
    lobby: ok,
    again: ok,
    act: async (action: Action) => (act(action) ? { ok: true as const } : { ok: false as const, error: "You can't play that." }),
    slam: null,
    // Next round, or a rematch once the game is over.
    ready: () => {
      if (stateRef.current.phase === 'gameOver') {
        setLog([]);
        commit(newGame(settings.mode));
      } else {
        const next = startNextRound(stateRef.current);
        pushLog(next.current, 'info', () => `Round ${next.round}: ${names[next.current]} starts`);
        commit(next);
      }
    },
    reaction,
    react,
  } satisfies RoomApi;

  return { room, view };
}
