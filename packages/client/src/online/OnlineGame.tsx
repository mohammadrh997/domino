import { useEffect, useRef, useState } from 'react';
import { predictPlay, type PlayerView, type RoomView, type SeatView } from '@domino/engine';
import type { GameController } from '../game/controller';
import { Game } from '../game/Game';
import type { RoomApi } from '../net/useRoom';
import type { VoiceApi } from '../net/useVoice';
import { hostControls } from './hostControls';
import { voiceUi } from './voiceUi';

/** The game screen, driven by the server's view of the room. */
export function OnlineGame({
  room,
  view,
  voice,
  onError,
}: {
  room: RoomApi;
  view: RoomView;
  voice: VoiceApi;
  onError: (e: string) => void;
}) {
  const serverGame = view.game!;
  // Your own move shows at once; the server's answer replaces it (or puts the tile back) a moment later.
  const [predicted, setPredicted] = useState<{ base: PlayerView; view: PlayerView } | null>(null);
  // Keep showing your move until the server's game has moved on. Other updates (someone joining voice,
  // a connection blip) come with a fresh copy of the same game and mustn't undo the move on screen.
  const game = predicted && sameMoment(predicted.base, serverGame) ? predicted.view : serverGame;
  const names = view.seats.map((s) => s.name);

  // The host's Back / Forward show at once on their own screen; everyone else follows the server.
  // `pending` is the step asked for and not yet confirmed (undefined: none).
  const [pending, setPending] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (pending !== undefined && view.replayStep === pending) setPending(undefined);
  }, [view.replayStep, pending]);
  useEffect(() => setPending(undefined), [serverGame.round, serverGame.phase]);
  const replayStep = pending !== undefined ? pending : view.replayStep;

  // Watchers don't vote on the next round or a rematch: they just wait with everyone.
  const waiting = view.watching || (view.you !== null && view.ready.includes(view.you));
  const waitingFor = view.seats
    .filter((s) => s.kind === 'human' && s.connected && !view.ready.includes(s.seat))
    .map((s) => (s.isYou ? 'you' : s.name));

  const c: GameController = {
    view: game,
    names,
    offline: view.seats.map((s) => s.kind === 'human' && !s.connected),
    bots: view.seats.map((s) => s.kind === 'bot'),
    timerSeconds: view.timer,
    turnRemainingMs: view.turnRemainingMs,
    turnTotalMs: view.turnTotalMs,
    log: view.log,
    roomCode: view.code,
    react: room.react,
    reaction: room.reaction,
    slam: room.slam,
    act: async (action, slam) => {
      if (action.type === 'play') {
        const next = predictPlay(serverGame, action.tile, action.end);
        if (next) setPredicted({ base: serverGame, view: next });
      }
      const r = await room.act(action, slam);
      if (!r.ok) {
        setPredicted(null);
        onError(r.error);
      }
    },
    round: {
      onNext: room.ready,
      waiting,
      waitingFor,
    },
    end: {
      onRematch: room.ready,
      waiting,
      waitingFor,
      ...(view.isHost && {
        onStartNow: async () => {
          const r = await room.again();
          if (!r.ok) onError(r.error);
        },
        onLobby: async () => {
          const r = await room.lobby();
          if (!r.ok) onError(r.error);
        },
      }),
    },
    onQuit: () => {
      if (view.watching || confirm('Leave this game? A bot will play your tiles.')) room.leave();
    },
    voice: voiceUi(voice, view),
    watchers: view.watchers.map((w) => ({ slot: w.slot, name: w.name, isYou: w.isYou })),
    host: view.isHost ? hostControls(room, view, onError) : undefined,
    peek: {
      mine: view.peek,
      ask: view.watching ? (seat) => void room.peekAsk(seat).then((r) => !r.ok && onError(r.error)) : undefined,
      stopMine: view.watching ? () => void room.peekStop() : undefined,
      requests: view.peekRequests ?? [],
      watchers: view.peekers ?? [],
      answer: (slot, allow) => void room.peekAnswer(slot, allow),
      stop: (slot) => void room.peekStop(slot),
    },
    replay: {
      step: replayStep,
      onStep: view.isHost
        ? async (step) => {
            setPending(step);
            const r = await room.replay(step);
            if (!r.ok) {
              setPending(undefined);
              onError(r.error);
            }
          }
        : undefined,
    },
    onWatch: view.watching
      ? undefined
      : async () => {
          if (!confirm('Watch instead? A bot will play your tiles, and anyone watching can take your seat.')) return;
          const r = await room.watch();
          if (!r.ok) onError(r.error);
        },
    onTakeSeat: view.watching
      ? async (seat: number) => {
          const r = await room.seat(seat);
          if (!r.ok) onError(r.error);
        }
      : undefined,
  };
  return (
    <>
      <Game c={c} />
      <SeatToasts seats={view.seats} />
    </>
  );
}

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

interface Toast {
  id: number;
  text: string;
}

/** Little notes when friends drop off, come back, leave or take a seat. */
function SeatToasts({ seats }: { seats: SeatView[] }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const prev = useRef(seats);
  useEffect(() => {
    const before = prev.current;
    prev.current = seats;
    const notes: string[] = [];
    seats.forEach((s, i) => {
      const b = before[i];
      if (!b || s.isYou) return;
      if (b.kind === 'human' && s.kind === 'bot') notes.push(`${b.name} left · a bot took over`);
      else if (b.kind !== 'human' && s.kind === 'human') notes.push(`${s.name} joined`);
      else if (b.kind === 'human' && s.kind === 'human' && b.connected && !s.connected)
        notes.push(`${s.name} lost connection`);
      else if (b.kind === 'human' && s.kind === 'human' && !b.connected && s.connected) notes.push(`${s.name} is back`);
    });
    if (notes.length === 0) return;
    const added = notes.map((text, k) => ({ id: Date.now() + k, text }));
    setToasts((t) => [...t, ...added].slice(-3));
    const timer = setTimeout(() => setToasts((t) => t.filter((x) => !added.includes(x))), 3500);
    return () => clearTimeout(timer);
  }, [seats]);
  if (toasts.length === 0) return null;
  return (
    <div className="seat-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="seat-toast">
          {t.text}
        </div>
      ))}
    </div>
  );
}
