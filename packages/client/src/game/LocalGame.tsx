import { useEffect, useRef, useState } from 'react';
import { BotBanter, canPass, playerView, slowAfterMs, type GameState, type Reaction } from '@domino/engine';
import type { GameController } from './controller';
import { Game } from './Game';
import { HUMAN, useLocalGame, type Settings } from './useLocalGame';

/** What the bots sometimes say back. */
const BOT_REPLIES = ['👍', '😂', '😎', '🔥', 'Nice!', '😮'];

/** A practice game against bots, run entirely in the browser. */
export function LocalGame({ settings, onQuit }: { settings: Settings; onQuit: () => void }) {
  const g = useLocalGame(settings);
  // Stepping back through the round that just ended; a new round starts at the end again.
  const [replayStep, setReplayStep] = useState<number | null>(null);
  useEffect(() => setReplayStep(null), [g.state.round, g.state.phase]);
  const [reaction, setReaction] = useState<Reaction | null>(null);
  const replyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(replyTimer.current), []);

  // Now and then a bot says something about a move, or hurries you along.
  const banter = useRef(new BotBanter());
  const bots = g.names.map((_, i) => i !== HUMAN);
  const say = (line: { seat: number; text: string } | null) => {
    if (!line) return;
    clearTimeout(replyTimer.current);
    replyTimer.current = setTimeout(() => setReaction({ seat: line.seat, text: line.text, id: Date.now() }), 700);
  };
  const before = useRef<GameState>(g.state);
  useEffect(() => {
    const was = before.current;
    const now = g.state;
    before.current = now;
    // Exactly one move since last time, in the same round: that move is what a bot might talk about.
    if (now.round !== was.round || now.actions.length !== was.actions.length + 1) return;
    say(banter.current.afterAction(was, now, now.actions[now.actions.length - 1]!, bots));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.state]);
  const turnKey = `${g.state.round}:${g.state.actions.length}`;
  useEffect(() => {
    const s = g.state;
    if (s.phase !== 'playing' || s.current !== HUMAN || canPass(s, HUMAN)) return;
    const id = setTimeout(() => say(banter.current.slow(s, HUMAN, bots)), slowAfterMs(settings.timer));
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey, g.state.phase]);

  const react = (text: string) => {
    setReaction({ seat: HUMAN, text, id: Date.now() });
    // Now and then a bot answers.
    clearTimeout(replyTimer.current);
    if (Math.random() < 0.5) {
      const bot = 1 + Math.floor(Math.random() * (g.names.length - 1));
      const reply = BOT_REPLIES[Math.floor(Math.random() * BOT_REPLIES.length)]!;
      replyTimer.current = setTimeout(() => setReaction({ seat: bot, text: reply, id: Date.now() }), 900 + Math.random() * 700);
    }
  };

  const c: GameController = {
    view: playerView(g.state, HUMAN),
    names: g.names,
    offline: g.names.map(() => false),
    bots: g.names.map((_, i) => i !== HUMAN),
    timerSeconds: settings.timer,
    turnRemainingMs: g.deadline ? Math.max(0, g.deadline - Date.now()) : null,
    turnTotalMs: g.deadline ? settings.timer * 1000 : null,
    log: g.log,
    act: (action) => g.act(action),
    react,
    reaction,
    round: { onNext: g.nextRound, waiting: false, waitingFor: [] },
    end: { onRematch: g.restart, waiting: false, waitingFor: [] },
    onQuit,
    replay: { step: replayStep, onStep: setReplayStep },
  };
  return <Game c={c} />;
}
