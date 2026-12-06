import { applyAction, MODES } from './game';
import type { Action, GameState, RoundStart } from './types';
import type { PlayerView } from './view';

/** A finished round as dealt, and every action in it: sent once the round is over. */
export interface RoundReplay {
  start: RoundStart;
  actions: Action[];
}

/**
 * The points a replay can stop at, as counts of actions: the deal (0), then after each play or pass.
 * Draws are folded into the play that follows them, so a step is always one turn.
 */
export function replayCuts(actions: readonly Action[]): number[] {
  const cuts = [0];
  actions.forEach((a, i) => {
    if (a.type !== 'draw' || i === actions.length - 1) cuts.push(i + 1);
  });
  return cuts;
}

/** How many steps back a finished round goes. */
export function replayLength(actions: readonly Action[]): number {
  return replayCuts(actions).length - 1;
}

export interface ReplayFrame {
  /** The view as the table looked after `step` turns, every hand face up. */
  view: PlayerView;
  /** The turn that led to it (null at the deal). */
  action: Action | null;
}

/** The finished round in `view`, wound back to after `step` turns. */
export function replayFrame(view: PlayerView, replay: RoundReplay, step: number): ReplayFrame {
  const cuts = replayCuts(replay.actions);
  const cut = cuts[Math.max(0, Math.min(step, cuts.length - 1))]!;
  const { start } = replay;
  let s: GameState = {
    mode: view.mode,
    config: MODES[view.mode],
    scores: view.scores.slice(),
    round: view.round,
    hands: start.hands.map((h) => h.slice()),
    boneyard: start.boneyard.slice(),
    line: [],
    current: start.current,
    mustOpenWith: start.mustOpenWith,
    lastPlayed: null,
    phase: 'playing',
    roundResult: null,
    missing: start.hands.map(() => []),
    history: view.history,
    winningTeam: null,
    roundStart: start,
    actions: [],
  };
  for (let i = 0; i < cut; i++) s = applyAction(s, replay.actions[i]!);
  const seat = view.spectating ? 0 : view.you;
  return {
    view: {
      ...view,
      hand: s.hands[seat]!.slice(),
      handCounts: s.hands.map((h) => h.length),
      boneyardCount: s.boneyard.length,
      line: s.line,
      current: s.current,
      revealedHands: s.hands.map((h) => h.slice()),
    },
    action: cut > 0 ? replay.actions[cut - 1]! : null,
  };
}
