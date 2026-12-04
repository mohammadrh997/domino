import { handPips, type PlayerView } from '@domino/engine';
import { TileSvg } from '../board/TileFace';

interface Props {
  view: PlayerView;
  names: string[];
  sideNames: string[];
  teams: boolean;
  onNext: () => void;
  onRestart: () => void;
  onQuit: () => void;
}

export function RoundOverlay({ view, names, sideNames, teams, onNext, onRestart, onQuit }: Props) {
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

  return (
    <div className="overlay" role="dialog" aria-modal="true">
      <div className="panel">
        {gameOver ? (
          <h2 className={youWon ? 'win' : 'lose'}>
            {youWon ? (teams ? 'Your team wins! 🎉' : 'You win! 🎉') : `${sideNames[view.winningTeam!]} win${teams ? '' : 's'} the game`}
          </h2>
        ) : (
          <h2>Round {view.round} over</h2>
        )}
        <p className="headline">{headline}</p>
        {r.winningTeam !== null && (
          <p className="points">
            +{r.points} for <strong>{sideNames[r.winningTeam]}</strong>
          </p>
        )}

        <ul className="reveal">
          {hands.map((h, p) => {
            const counted = r.winningTeam !== null && sideOf(p) !== r.winningTeam;
            return (
              <li key={p} className={p === r.winner ? 'reveal-winner' : ''}>
                <span className="reveal-name">
                  {names[p]}
                  {teams && <small> · {sideNames[sideOf(p)]}</small>}
                </span>
                <span className="reveal-tiles">
                  {h.length === 0 ? <em>no tiles left</em> : h.map((t) => <TileSvg key={`${t[0]}-${t[1]}`} top={t[0]} bottom={t[1]} className="mini-tile" />)}
                </span>
                <span className={`reveal-pips ${counted ? 'counted' : ''}`}>{handPips(h)}</span>
              </li>
            );
          })}
        </ul>

        <div className="final-scores">
          {[0, 1].map((s) => (
            <div key={s} className={`score ${s === view.yourTeam ? 'score-mine' : ''}`}>
              <span className="score-name">{sideNames[s]}</span>
              <span className="score-value">{view.scores[s]}</span>
            </div>
          ))}
          <div className="score-target">to {view.targetScore}</div>
        </div>

        <div className="panel-actions">
          {gameOver ? (
            <>
              <button className="btn" onClick={onQuit}>Menu</button>
              <button className="btn btn-primary" onClick={onRestart}>Play again</button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={onNext} autoFocus>
              Next round
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
