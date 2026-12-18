import type { PlayerView } from '@domino/engine';
import type { GameController } from './controller';

interface CardProps {
  view: PlayerView;
  names: string[];
  sideLabel: (side: number) => string;
  teams: boolean;
  c: GameController;
  /** Docked over the bottom of the board on narrow screens instead of in the side column. */
  compact?: boolean;
}

/**
 * The end-of-round result: who won and how many points, plus the next step.
 * It sits beside the table, so everyone's revealed tiles stay in view.
 */
export function RoundCard({ view, names, sideLabel, teams, c, compact }: CardProps) {
  const r = view.roundResult!;
  const gameOver = view.phase === 'gameOver';
  const watching = view.spectating;
  const weWon = !watching && r.winningTeam !== null && r.winningTeam === view.yourTeam;
  const youWonGame = !watching && gameOver && view.winningTeam === view.yourTeam;

  let verdict: string;
  if (r.winningTeam === null) verdict = 'Tie: nobody scores';
  else if (watching) verdict = teams ? `${sideLabel(r.winningTeam)} win` : `${names[r.winner!]} wins`;
  else if (weWon) verdict = teams ? 'Your team wins!' : 'You win!';
  else verdict = teams ? 'Them win' : `${names[r.winner!]} wins`;

  let why: string;
  if (r.reason === 'domino') why = `${names[r.winner!]} went out`;
  else if (r.winner === null) why = 'Blocked: lowest hands tied';
  else why = `Blocked: ${names[r.winner]} had the lowest hand (${r.pips[r.winner]})`;

  const tone = r.winningTeam === null || watching ? 'tie' : weWon ? 'win' : 'lose';

  return (
    <section
      className={`round-card round-card-${tone} ${compact ? 'round-card-compact' : ''} ${gameOver ? 'round-card-over' : ''}`}
      aria-live="polite"
    >
      {youWonGame && <Confetti />}
      {gameOver ? (
        <h2 className={`game-verdict ${youWonGame || watching ? 'win' : 'lose'}`}>
          {youWonGame
            ? teams
              ? 'Your team wins the game! 🎉'
              : 'You win the game! 🎉'
            : `${sideLabel(view.winningTeam!)} win${teams ? '' : 's'} the game`}
        </h2>
      ) : (
        <span className="round-card-title">Round {view.round}</span>
      )}
      <div className="round-card-verdict">
        <span className="verdict-text">{verdict}</span>
        {r.winningTeam !== null && <span className="verdict-points">+{r.points}</span>}
      </div>
      <p className="round-card-why">{why}</p>

      <div className="round-card-actions">
        {gameOver ? (
          c.end.waiting ? (
            <>
              <p className="waiting">
                Rematch! Waiting for {c.end.waitingFor.length ? c.end.waitingFor.join(', ') : 'everyone'}…
              </p>
              {c.end.onStartNow && (
                <button className="link-btn" onClick={c.end.onStartNow}>
                  Start now
                </button>
              )}
            </>
          ) : (
            <>
              {c.end.onLobby && (
                <button className="btn" onClick={c.end.onLobby}>
                  Back to room
                </button>
              )}
              <button className="btn btn-primary" onClick={c.end.onRematch} autoFocus>
                Rematch
              </button>
            </>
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
        {/* Watching: between rounds (or games) take a bot's seat, ready for the next one. */}
        {watching && c.onTakeSeat && c.bots.some(Boolean) && (
          <div className="round-card-seats">
            {c.bots.map(
              (isBot, seat) =>
                isBot && (
                  <button key={seat} className="btn btn-small" onClick={() => c.onTakeSeat!(seat)}>
                    Take {names[seat]}'s seat
                  </button>
                ),
            )}
          </div>
        )}
        {gameOver && (
          <button className="link-btn" onClick={c.onQuit}>
            {c.roomCode ? 'Leave room' : 'Menu'}
          </button>
        )}
      </div>
    </section>
  );
}

/** Points per round, in two columns, with the running totals underneath. */
export function ScoreSheet({
  view,
  sideLabel,
  onClose,
  roomCode,
}: {
  view: PlayerView;
  sideLabel: (side: number) => string;
  onClose?: () => void;
  /** Shown here on a phone, where the top bar has no room for it. */
  roomCode?: string;
}) {
  const sides = [view.yourTeam, 1 - view.yourTeam];
  return (
    <section className="score-sheet" aria-label="Score sheet">
      <header className="score-sheet-head">
        <h3>Score sheet</h3>
        {roomCode && <span className="room-chip sheet-room">Room {roomCode}</span>}
        {onClose && (
          <button className="icon-btn" onClick={onClose} aria-label="Close the score sheet">
            ✕
          </button>
        )}
      </header>
      <table>
        <thead>
          <tr>
            <th className="col-round">#</th>
            {sides.map((s) => (
              <th key={s} className={s === view.yourTeam ? 'mine' : ''}>
                {sideLabel(s)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {view.history.length === 0 && (
            <tr>
              <td colSpan={3} className="empty">
                No rounds yet
              </td>
            </tr>
          )}
          {view.history.map((h, i) => (
            <tr key={h.round} className={i === view.history.length - 1 ? 'latest' : ''}>
              <td className="col-round">{h.round}</td>
              {h.winningTeam === null ? (
                <td colSpan={2} className="tie">
                  tie
                </td>
              ) : (
                sides.map((s) => (
                  <td key={s} className={h.winningTeam === s ? 'scored' : 'nil'}>
                    {h.winningTeam === s ? h.points : '–'}
                  </td>
                ))
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="col-round">Total</td>
            {sides.map((s) => (
              <td key={s} className={s === view.yourTeam ? 'mine' : ''}>
                {view.scores[s]}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
      <p className="score-sheet-target">First to {view.targetScore}</p>
    </section>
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
