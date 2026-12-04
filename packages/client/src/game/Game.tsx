import { useEffect, useMemo, useState } from 'react';
import {
  openEnds,
  otherPip,
  playerView,
  sameTile,
  teamOf,
  tileKey,
  type End,
  type Tile,
} from '@domino/engine';
import { Board, type Ghost } from '../board/Board';
import { TileBack, TileSvg } from '../board/TileFace';
import { HUMAN, useLocalGame, type Settings } from './useLocalGame';
import { RoundOverlay } from './RoundOverlay';

interface Props {
  settings: Settings;
  onQuit: () => void;
}

export function Game({ settings, onQuit }: Props) {
  const { state, names, log, deadline, act, nextRound, restart } = useLocalGame(settings);
  const view = playerView(state, HUMAN);
  const [selected, setSelected] = useState<string | null>(null);
  const myTurn = view.phase === 'playing' && view.current === HUMAN;

  // Drop the selection whenever the turn moves on.
  useEffect(() => setSelected(null), [state.current, state.line.length, state.round]);

  const sideNames = state.config.teams ? ['Us', 'Them'] : [names[0]!, names[1]!];

  const hand = useMemo(
    () => view.hand.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.hands[HUMAN]],
  );

  const movesFor = (t: Tile) => view.legalMoves.filter((m) => sameTile(m.tile, t));

  const ghosts: Ghost[] = useMemo(() => {
    if (!selected || !myTurn) return [];
    const t = hand.find((h) => tileKey(h) === selected);
    const ends = openEnds(state.line);
    if (!t || !ends) return [];
    return movesFor(t).map((m) => {
      const pip = m.end === 'left' ? ends.left : ends.right;
      const other = otherPip(t, pip);
      return {
        end: m.end,
        placed:
          m.end === 'left'
            ? { tile: t, left: other, right: pip, player: HUMAN, order: state.line.length }
            : { tile: t, left: pip, right: other, player: HUMAN, order: state.line.length },
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, myTurn, state.line, hand]);

  function onTapTile(t: Tile) {
    if (!myTurn) return;
    const moves = movesFor(t);
    if (moves.length === 0) return;
    if (moves.length === 1) {
      act({ type: 'play', player: HUMAN, tile: t, end: moves[0]!.end });
      return;
    }
    const key = tileKey(t);
    setSelected(selected === key ? null : key);
  }

  function onPickEnd(end: End) {
    const t = hand.find((h) => tileKey(h) === selected);
    if (t) act({ type: 'play', player: HUMAN, tile: t, end });
  }

  let status: string;
  if (view.phase !== 'playing') status = 'Round over';
  else if (!myTurn) status = `${names[view.current]} is thinking…`;
  else if (view.mustOpenWith) status = 'You have 6|6: tap it to start the round';
  else if (selected) status = 'Tap a glowing spot to choose the end';
  else if (view.canDraw) status = 'No tile fits: draw from the boneyard';
  else if (view.canPass) status = 'No tile fits: pass';
  else status = view.line.length === 0 ? 'Your turn: play any tile' : 'Your turn';

  // Seats around the table, clockwise from you at the bottom.
  const seats =
    state.config.players === 2
      ? [{ player: 1, pos: 'top' as const }]
      : [
          { player: 1, pos: 'left' as const },
          { player: 2, pos: 'top' as const },
          { player: 3, pos: 'right' as const },
        ];

  const recentLog = log.slice(-3);

  return (
    <div className={`game game-${state.config.players}p`}>
      <header className="topbar">
        <button className="link-btn" onClick={onQuit} aria-label="Back to menu">
          ← Menu
        </button>
        <div className="scores">
          {[0, 1].map((side) => (
            <div key={side} className={`score ${side === view.yourTeam ? 'score-mine' : ''}`}>
              <span className="score-name">{sideNames[side]}</span>
              <span className="score-value">{view.scores[side]}</span>
            </div>
          ))}
          <div className="score-target">to {view.targetScore}</div>
        </div>
        <div className="round-label">Round {view.round}</div>
      </header>

      <main className="table">
        {seats.map(({ player, pos }) => (
          <Seat
            key={player}
            pos={pos}
            name={names[player]!}
            count={view.handCounts[player]!}
            active={view.phase === 'playing' && view.current === player}
            partner={state.config.teams && teamOf(state, player) === view.yourTeam}
          />
        ))}

        <div className="board-wrap">
          <Board line={view.line} ghosts={ghosts} onPickEnd={onPickEnd} />
          {view.mode === 'draw2' && (
            <div className="boneyard" title="Tiles left to draw">
              <svg viewBox="-0.52 -1.02 1.04 2.04" className="boneyard-tile">
                <TileBack />
              </svg>
              <span>{view.boneyardCount}</span>
            </div>
          )}
          <ul className="log" aria-live="polite">
            {recentLog.map((e) => (
              <li key={e.id}>{e.text}</li>
            ))}
          </ul>
        </div>
      </main>

      <footer className={`me ${myTurn ? 'me-active' : ''}`}>
        <div className="me-bar">
          <span className="me-name">
            {names[HUMAN]}
            {myTurn && <span className="turn-dot" />}
          </span>
          <span className="status">{status}</span>
          <span className="me-actions">
            {myTurn && view.canDraw && (
              <button className="btn btn-primary" onClick={() => act({ type: 'draw', player: HUMAN })}>
                Draw
              </button>
            )}
            {myTurn && view.canPass && (
              <button className="btn btn-primary" onClick={() => act({ type: 'pass', player: HUMAN })}>
                Pass
              </button>
            )}
          </span>
        </div>
        <div className="timer-track">
          {deadline && settings.timer > 0 && (
            <div key={deadline} className="timer-fill" style={{ animationDuration: `${settings.timer}s` }} />
          )}
        </div>
        <div className="hand">
          {hand.map((t) => {
            const key = tileKey(t);
            const playable = myTurn && movesFor(t).length > 0;
            return (
              <button
                key={key}
                className={[
                  'hand-tile',
                  playable ? 'playable' : '',
                  myTurn && !playable ? 'dim' : '',
                  selected === key ? 'selected' : '',
                ].join(' ')}
                onClick={() => onTapTile(t)}
                disabled={!playable}
                aria-label={`Tile ${t[0]} ${t[1]}`}
              >
                <TileSvg top={t[0]} bottom={t[1]} />
              </button>
            );
          })}
        </div>
      </footer>

      {view.phase !== 'playing' && view.roundResult && (
        <RoundOverlay
          view={view}
          names={names}
          sideNames={sideNames}
          teams={state.config.teams}
          onNext={nextRound}
          onRestart={restart}
          onQuit={onQuit}
        />
      )}
    </div>
  );
}

function Seat({
  pos,
  name,
  count,
  active,
  partner,
}: {
  pos: 'top' | 'left' | 'right';
  name: string;
  count: number;
  active: boolean;
  partner: boolean;
}) {
  return (
    <div className={`seat seat-${pos} ${active ? 'seat-active' : ''}`}>
      <div className="seat-label">
        <span className="seat-name">{name}</span>
        {partner && <span className="tag">partner</span>}
        {active && <span className="thinking" aria-label="thinking"><i /><i /><i /></span>}
      </div>
      <div className="seat-tiles" aria-label={`${count} tiles`}>
        {Array.from({ length: count }, (_, i) => (
          <svg key={i} viewBox="-0.52 -1.02 1.04 2.04" className="back-tile">
            <TileBack />
          </svg>
        ))}
        <span className="seat-count">{count}</span>
      </div>
    </div>
  );
}
