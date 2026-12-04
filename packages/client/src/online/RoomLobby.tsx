import { useState } from 'react';
import { TIMER_CHOICES, type Mode, type RoomView, type SeatView } from '@domino/engine';
import type { RoomApi } from '../net/useRoom';
import { MODE_INFO } from '../modes';

export function inviteLink(code: string): string {
  const u = new URL(window.location.href);
  u.search = `?room=${code}`;
  u.hash = '';
  return u.toString();
}

/** The room before the game: share the link, pick seats, host picks settings and starts. */
export function RoomLobby({ room, view, onError }: { room: RoomApi; view: RoomView; onError: (e: string) => void }) {
  const [copied, setCopied] = useState(false);
  const link = inviteLink(view.code);
  const teams = view.mode === 'block4';
  const humans = view.seats.filter((s) => s.kind === 'human').length;
  const empty = view.seats.length - humans;

  async function run(p: Promise<{ ok: boolean; error?: string }>) {
    const r = await p;
    if (!r.ok && r.error) onError(r.error);
  }

  async function share() {
    const text = `Join my domino game: ${link}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Domino', text, url: link });
        return;
      } catch {
        /* cancelled: fall back to copy */
      }
    }
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  const seatCard = (s: SeatView) => (
    <li key={s.seat} className={`seat-card ${s.isYou ? 'mine' : ''} ${s.kind === 'empty' ? 'open' : ''}`}>
      {s.kind === 'empty' ? (
        <>
          <span className="seat-card-name">Open seat</span>
          <small>A bot plays if nobody sits here</small>
          <button className="btn btn-small" onClick={() => run(room.seat(s.seat))}>
            Sit here
          </button>
        </>
      ) : (
        <>
          <span className="seat-card-name">
            {s.name}
            {s.isYou && <span className="tag">you</span>}
            {s.isHost && <span className="tag tag-dim">host</span>}
          </span>
          <small className={s.connected ? 'online' : 'offline'}>{s.connected ? 'here' : 'offline'}</small>
        </>
      )}
    </li>
  );

  return (
    <div className="lobby">
      <div className="lobby-card room-card">
        <div className="room-head">
          <button className="link-btn" onClick={room.leave}>
            ← Leave
          </button>
          <span className="room-label">Room</span>
        </div>
        <div className="room-code" aria-label={`Room code ${view.code.split('').join(' ')}`}>
          {view.code}
        </div>

        <div className="invite">
          <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
          <button className="btn btn-primary" onClick={share}>
            {copied ? 'Copied!' : 'Invite'}
          </button>
        </div>
        <p className="hint">Send the link to your friends, or tell them the code.</p>

        {teams ? (
          <div className="teams">
            {[0, 1].map((team) => (
              <div key={team} className="team">
                <h3>{team === (view.you ?? 0) % 2 ? 'Your team' : 'Other team'}</h3>
                <ul>{[team, team + 2].map((i) => seatCard(view.seats[i]!))}</ul>
              </div>
            ))}
          </div>
        ) : (
          <ul className="seat-list">{view.seats.map(seatCard)}</ul>
        )}
        {teams && <p className="hint">Partners sit across from each other. Pick a seat to choose your partner.</p>}

        {view.isHost ? (
          <>
            <fieldset className="field">
              <legend>Game</legend>
              <div className="choices">
                {(Object.keys(MODE_INFO) as Mode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`choice ${view.mode === m ? 'on' : ''}`}
                    onClick={() => run(room.settings(m, view.timer))}
                    aria-pressed={view.mode === m}
                  >
                    <strong>{MODE_INFO[m].title}</strong>
                    <small>{MODE_INFO[m].detail}</small>
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset className="field">
              <legend>Turn timer</legend>
              <div className="segmented">
                {TIMER_CHOICES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={view.timer === t ? 'on' : ''}
                    onClick={() => run(room.settings(view.mode, t))}
                    aria-pressed={view.timer === t}
                  >
                    {t === 0 ? 'Off' : `${t}s`}
                  </button>
                ))}
              </div>
            </fieldset>
            <button className="btn btn-primary btn-big" onClick={() => run(room.start())}>
              Start game{empty > 0 ? ` (+${empty} bot${empty > 1 ? 's' : ''})` : ''}
            </button>
          </>
        ) : (
          <p className="waiting">
            {MODE_INFO[view.mode].title} · {MODE_INFO[view.mode].detail} · timer{' '}
            {view.timer ? `${view.timer}s` : 'off'}
            <br />
            Waiting for {view.seats.find((s) => s.isHost)?.name ?? 'the host'} to start…
          </p>
        )}
      </div>
    </div>
  );
}
