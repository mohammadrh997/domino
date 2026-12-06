import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyAction,
  botAction,
  canPass,
  newGame,
  pickBotNames,
  type BotLevel,
  resolveTimeout,
  startNextRound,
  type Action,
  type GameState,
  type Mode,
} from '@domino/engine';

/** In a local game you always sit in seat 0. */
export const HUMAN = 0;

export interface Settings {
  mode: Mode;
  /** Seconds per turn; 0 = no timer. */
  timer: number;
  name: string;
  /** How well the bots play in practice games. */
  bots: BotLevel;
}

export interface LogEntry {
  id: number;
  player: number;
  kind: Action['type'] | 'timeout' | 'info';
  count: number;
  text: string;
}

/** You, then a random name for each bot. Picked once per practice session. */
export function seatNames(settings: Settings): string[] {
  const you = settings.name.trim() || 'You';
  return [you, ...pickBotNames(settings.mode === 'draw2' ? 1 : 3, [you])];
}

const BOT_PLAY_MS = 850;
/** The first tile of a round waits for the deal animation. */
const DEAL_MS = 1000;
/** Nothing to play and nothing to draw: you pass on your own after this. */
const AUTO_PASS_MS = 1100;
const BOT_DRAW_MS = 350;

let nextLogId = 1;

export function useLocalGame(settings: Settings) {
  const [names] = useState(() => seatNames(settings));
  const [state, setState] = useState<GameState>(() => newGame(settings.mode));
  const stateRef = useRef(state);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [deadline, setDeadline] = useState<number | null>(null);

  const pushLog = useCallback((player: number, kind: LogEntry['kind'], text: (count: number) => string) => {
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
      else if (action.type === 'draw')
        pushLog(action.player, 'draw', (n) => `${who} drew ${n === 1 ? 'a tile' : `${n} tiles`}`);
      else pushLog(action.player, 'pass', () => `${who} passed`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [names.join('|'), pushLog],
  );

  const act = useCallback(
    (action: Action) => {
      try {
        const next = applyAction(stateRef.current, action);
        describe(action);
        commit(next);
      } catch (e) {
        console.warn(e);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, act]);

  // Stuck on your turn: pass for you.
  useEffect(() => {
    if (state.phase !== 'playing' || state.current !== HUMAN || !canPass(state, HUMAN)) return;
    const t = setTimeout(() => act({ type: 'pass', player: HUMAN }), AUTO_PASS_MS);
    return () => clearTimeout(t);
  }, [state, act]);

  // Your turn timer. Drawing doesn't restart it: it's one clock per turn.
  const turnKey = `${state.round}:${state.line.length}:${state.current}:${state.phase}`;
  useEffect(() => {
    const s = stateRef.current;
    if (!settings.timer || s.phase !== 'playing' || s.current !== HUMAN) {
      setDeadline(null);
      return;
    }
    const ms = settings.timer * 1000;
    setDeadline(Date.now() + ms);
    const t = setTimeout(() => {
      const before = stateRef.current;
      if (before.phase !== 'playing' || before.current !== HUMAN) return;
      const after = resolveTimeout(before, Math.random, (s) => botAction(s, Math.random, 'normal'));
      const played = after.line.find((t) => t.order === before.line.length && t.player === HUMAN);
      const drew = after.boneyard.length < before.boneyard.length;
      const what = played
        ? `played ${played.tile[0]}|${played.tile[1]}`
        : drew
          ? 'drew'
          : 'passed';
      pushLog(HUMAN, 'timeout', () => `Time's up! ${names[HUMAN]} auto-${what}`);
      commit(after);
    }, ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey, settings.timer]);

  const nextRound = useCallback(() => {
    const next = startNextRound(stateRef.current);
    pushLog(next.current, 'info', () => `Round ${next.round}: ${names[next.current]} starts`);
    commit(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit, pushLog, names.join('|')]);

  const restart = useCallback(() => {
    setLog([]);
    commit(newGame(settings.mode));
  }, [commit, settings.mode]);

  return { state, names, log, deadline, act, nextRound, restart };
}
