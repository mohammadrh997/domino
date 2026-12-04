import type { RoomView } from '@domino/engine';
import type { GameController } from '../game/controller';
import { Game } from '../game/Game';
import type { RoomApi } from '../net/useRoom';

/** The game screen, driven by the server's view of the room. */
export function OnlineGame({ room, view, onError }: { room: RoomApi; view: RoomView; onError: (e: string) => void }) {
  const game = view.game!;
  const names = view.seats.map((s) => s.name);
  const host = view.seats.find((s) => s.isHost);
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
    log: view.log,
    roomCode: view.code,
    react: room.react,
    reaction: room.reaction,
    act: async (action) => {
      const r = await room.act(action);
      if (!r.ok) onError(r.error);
    },
    round: {
      onNext: room.ready,
      waiting: view.you !== null && view.ready.includes(view.you),
      waitingFor,
    },
    end: view.isHost
      ? {
          onAgain: async () => {
            const r = await room.again();
            if (!r.ok) onError(r.error);
          },
          onLobby: async () => {
            const r = await room.lobby();
            if (!r.ok) onError(r.error);
          },
        }
      : { waitingForHost: host?.name },
    onQuit: () => {
      if (confirm('Leave this game? A bot will play your tiles.')) room.leave();
    },
  };
  return <Game c={c} />;
}
