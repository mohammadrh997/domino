import { playerView } from '@domino/engine';
import type { GameController } from './controller';
import { Game } from './Game';
import { HUMAN, useLocalGame, type Settings } from './useLocalGame';

/** A practice game against bots, run entirely in the browser. */
export function LocalGame({ settings, onQuit }: { settings: Settings; onQuit: () => void }) {
  const g = useLocalGame(settings);
  const c: GameController = {
    view: playerView(g.state, HUMAN),
    names: g.names,
    offline: g.names.map(() => false),
    bots: g.names.map((_, i) => i !== HUMAN),
    timerSeconds: settings.timer,
    turnRemainingMs: g.deadline ? Math.max(0, g.deadline - Date.now()) : null,
    log: g.log,
    act: g.act,
    round: { onNext: g.nextRound, waiting: false, waitingFor: [] },
    end: { onAgain: g.restart },
    onQuit,
  };
  return <Game c={c} />;
}
