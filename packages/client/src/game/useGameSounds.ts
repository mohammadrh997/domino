import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { PlayerView } from '@domino/engine';
import { buzz, isMuted, onMuteChange, setMuted, sfx } from '../sound';

export function useMuted(): [boolean, (m: boolean) => void] {
  const m = useSyncExternalStore(
    (fn) => {
      const off = onMuteChange(fn);
      return () => void off();
    },
    isMuted,
  );
  return [m, setMuted];
}

/**
 * Plays sounds for what just happened, by comparing each new view with the last one.
 * Works the same for local and online games.
 */
export function useGameSounds(view: PlayerView, turnRemainingMs: number | null, timerSeconds: number) {
  const prev = useRef<PlayerView | null>(null);

  useEffect(() => {
    const p = prev.current;
    prev.current = view;
    if (!p || p.round !== view.round) {
      // New round: say whose turn it is if it's yours.
      if (view.phase === 'playing' && view.current === view.you) setTimeout(() => sfx.turn(), 400);
      return;
    }

    const played = view.line.length > p.line.length;
    const drew = p.boneyardCount - view.boneyardCount;
    if (played) {
      sfx.play();
      buzz(12);
    }
    if (drew > 0 && !played) sfx.draw();
    if (!played && drew <= 0 && p.current !== view.current && p.phase === 'playing') sfx.pass();

    if (p.phase === 'playing' && view.phase !== 'playing' && view.roundResult) {
      const r = view.roundResult;
      setTimeout(() => {
        if (view.phase === 'gameOver') {
          if (view.winningTeam === view.yourTeam) sfx.fanfare();
          else sfx.lose();
        } else if (r.winningTeam === null) sfx.pass();
        else if (r.winningTeam === view.yourTeam) sfx.win();
        else sfx.lose();
      }, 350);
      return;
    }

    const myTurnNow = view.phase === 'playing' && view.current === view.you;
    const myTurnBefore = p.phase === 'playing' && p.current === p.you;
    if (myTurnNow && !myTurnBefore) {
      setTimeout(() => sfx.turn(), played ? 250 : 0);
      buzz([25, 60, 25]);
    }
  }, [view]);

  // Ticks for the last five seconds of your turn.
  const myTurn = view.phase === 'playing' && view.current === view.you;
  const turnKey = `${view.round}:${view.line.length}:${view.current}`;
  useEffect(() => {
    if (!myTurn || !timerSeconds || turnRemainingMs === null) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let s = 5; s >= 1; s--) {
      const at = turnRemainingMs - s * 1000;
      if (at >= 0) timers.push(setTimeout(() => sfx.tick(s <= 2), at));
    }
    return () => timers.forEach(clearTimeout);
    // Only when a new turn starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey, myTurn]);
}
