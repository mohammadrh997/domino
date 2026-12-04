import { handPips, type PlayerView } from '@domino/engine';
import { TileSvg } from '../board/TileFace';
import type { GameController } from './controller';

interface Props {
  view: PlayerView;
  names: string[];
  sideLabel: (side: number) => string;
  teams: boolean;
  c: GameController;
}

export function RoundOverlay({ view, names, sideLabel, teams, c }: Props) {
  const r = view.roundResult!;
  const gameOver = view.phase === 'gameOver';
  const hands = view.revealedHands ?? [];
  // Same rule as the engine: partners sit across, so seats 0 & 2 vs 1 & 3.
  const sideOf = (p: number) => (teams ? p % 2 : p);

  let headline: string;
  if (r.reason === 'domino') headline = `${names[r.winner!]} played all their tiles!`;
  else if (r.winner === null) headline = 'Blocked: a tie, so nobody scores';
  else headline = `Blocked: ${names[r.winner]} has the lowest hand`;

  const youWon = gameOver && view.winningTeam === view.yourTeam;
  const winnerLabel = gameOver ? sideLabel(view.winningTeam!) : '';

  return (
    <div className="overlay" role="dialog" aria-modal="true">
      {youWon && <Confetti />}
      <div className={`panel ${gameOver ? 'panel-final' : ''}`}>
        {gameOver ? (
          <h2 className={youWon ? 'win' : 'lose'}>
            {youWon ? (teams ? 'Your team wins! 🎉' : 'You win! 🎉') : `${winnerLabel} win${teams ? '' : 's'} the game`}
          </h2>
        ) : (
          <h2>Round {view.round} over</h2>
        )}
        <p className="headline">{headline}</p>
        {r.winningTeam !== null && (
          <p className="points">
            +{r.points} for <strong>{sideLabel(r.winningTeam)}</strong>
          </p>
        )}

        <ul className="reveal">
          {hands.map((h, p) => {
            const counted = r.winningTeam !== null && sideOf(p) !== r.winningTeam;
            return (
              <li key={p} className={p === r.winner ? 'reveal-winner' : ''}>
                <span className="reveal-name">
                  {names[p]}
                  {teams && <small> · {sideLabel(sideOf(p))}</small>}
                </span>
                <span className="reveal-tiles">
                  {h.length === 0 ? (
                    <em>no tiles left</em>
                  ) : (
                    h.map((t) => <TileSvg key={`${t[0]}-${t[1]}`} top={t[0]} bottom={t[1]} className="mini-tile" />)
                  )}
                </span>
                <span className={`reveal-pips ${counted ? 'counted' : ''}`}>{handPips(h)}</span>
              </li>
            );
          })}
        </ul>

        <div className="final-scores">
          {[view.yourTeam, 1 - view.yourTeam].map((s) => (
            <div key={s} className={`score ${s === view.yourTeam ? 'score-mine' : ''}`}>
              <span className="score-name">{sideLabel(s)}</span>
              <span className="score-value">{view.scores[s]}</span>
            </div>
          ))}
          <div className="score-target">to {view.targetScore}</div>
        </div>

        <div className="panel-actions">
          {gameOver ? (
            c.end.onAgain ? (
              <>
                {c.end.onLobby && (
                  <button className="btn" onClick={c.end.onLobby}>
                    Back to room
                  </button>
                )}
                <button className="btn btn-primary" onClick={c.end.onAgain}>
                  Play again
                </button>
              </>
            ) : (
              <p className="waiting">Waiting for {c.end.waitingForHost ?? 'the host'} to start again…</p>
            )
          ) : c.round.waiting ? (
            <p className="waiting">
              Waiting for {c.round.waitingFor.length ? c.round.waitingFor.join(', ') : 'everyone'}…
            </p>
          ) : (
            <button className="btn btn-primary" onClick={c.round.onNext} autoFocus>
              Next round
            </button>
          )}
        </div>
        {gameOver && (
          <div className="panel-actions panel-actions-secondary">
            <button className="link-btn" onClick={c.onQuit}>
              {c.roomCode ? 'Leave room' : 'Menu'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const CONFETTI_COLORS = ['#f4c95d', '#fbf8ef', '#6fdc8c', '#ff8a7a', '#7ab8ff'];

/** A light, CSS-only burst of confetti. */
function Confetti() {
  const pieces = Array.from({ length: 60 }, (_, i) => {
    const left = (i * 37) % 100;
    const delay = ((i * 53) % 100) / 100;
    const dur = 2.4 + ((i * 29) % 100) / 60;
    const size = 6 + ((i * 17) % 6);
    return (
      <i
        key={i}
        style={{
          left: `${left}%`,
          width: size,
          height: size * 0.45,
          background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          animationDelay: `${delay}s`,
          animationDuration: `${dur}s`,
        }}
      />
    );
  });
  return (
    <div className="confetti" aria-hidden>
      {pieces}
    </div>
  );
}
