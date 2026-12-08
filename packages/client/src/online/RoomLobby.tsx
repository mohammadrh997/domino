import { useState } from 'react';
import { BOT_LEVELS, TIMER_CHOICES, type Mode, type RoomView, type SeatView } from '@domino/engine';
import { HostMenu } from '../game/HostMenu';
import { goFullscreen } from '../fullscreen';
import { SeatMic, VoiceButtons } from '../game/VoiceButtons';
import type { RoomApi } from '../net/useRoom';
import type { VoiceApi } from '../net/useVoice';
import { MODE_INFO } from '../modes';
import { hostControls } from './hostControls';
import { voiceUi } from './voiceUi';

export function inviteLink(code: string): string {
  const u = new URL(window.location.href);
  u.search = `?room=${code}`;
  u.hash = '';
  return u.toString();
}

/** The room before the game: share the link, pick seats, host picks settings and starts. */
export function RoomLobby({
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
  const v = voiceUi(voice, view);
  const host = view.isHost ? hostControls(room, view, onError) : null;
  const [copied, setCopied] = useState(false);
  const link = inviteLink(view.code);
  const teams = view.mode === 'block4';
  const humans = view.seats.filter((s) => s.kind === 'human').length;
  const empty = view.seats.length - humans;

  async function run(p: Promise<{ ok: boolean; error?: string }>) {
    const r = await p;
    if (!r.ok && r.error) onError(r.error);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onError('Could not copy. The code is ' + view.code);
    }
  }

  /** The phone's own share sheet (WhatsApp and friends); on computers without one, copy the link. */
  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Domino', text: `Join my domino game! Room ${view.code}`, url: link });
      } catch {
        /* closed the share sheet */
      }
      return;
    }
    await copy();
  }

  // Seats around a little table, drawn from where you sit: you at the bottom, the next player on your right.
  const n = view.seats.length;
  const me = view.you ?? 0;
  const spots = n === 2 ? (['bottom', 'top'] as const) : (['bottom', 'right', 'top', 'left'] as const);

  const tableSeat = (s: SeatView, spot: string) => {
    // Watchers have no partner: the table is just drawn from seat 0's side for them.
    const partner = teams && view.you !== null && s.seat !== me && s.seat % 2 === me % 2;
    return (
      <div
        key={s.seat}
        className={`table-seat table-seat-${spot} ${s.isYou ? 'mine' : ''} ${s.kind === 'empty' ? 'open' : ''}`}
      >
        {s.kind === 'empty' ? (
          <>
            <span className="table-seat-name">Open seat</span>
            <button className="btn btn-small" onClick={() => run(room.seat(s.seat))}>
              Sit here
            </button>
            {partner && <span className="tag">partner</span>}
          </>
        ) : (
          <>
            <span className="table-seat-name">
              <i className={`dot ${s.connected ? 'dot-on' : ''}`} title={s.connected ? 'Here' : 'Offline'} />
              {s.name}
              {v.seats[s.seat] && (
                <SeatMic voice={v.seats[s.seat]!} name={s.name} onToggle={() => v.toggleSilence(s.seat)} />
              )}
            </span>
            {host && !s.isYou && <HostMenu host={host} slot={s.seat} name={s.name} />}
            <span className="table-seat-tags">
              {s.isYou && <span className="tag">you</span>}
              {partner && <span className="tag">partner</span>}
              {s.isHost && <span className="tag tag-dim">host</span>}
            </span>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="lobby">
      <div className="lobby-card room-card">
        <div className="room-head">
          <button className="link-btn" onClick={room.leave}>
            ← Leave
          </button>
          <span className="room-label">Room code</span>
        </div>
        <div className="code-tiles" aria-label={`Room code ${view.code.split('').join(' ')}`}>
          {view.code.split('').map((ch, i) => (
            <span key={i} className="code-tile" style={{ animationDelay: `${i * 70}ms` }}>
              {ch}
            </span>
          ))}
        </div>

        <div className="invite-actions">
          <button className="btn btn-primary btn-share" onClick={share}>
            <ShareIcon /> Share invite
          </button>
          <button className="btn" onClick={copy}>
            {copied ? 'Copied!' : 'Copy link'}
          </button>
        </div>
        <p className="hint">Friends open the link, or type the code on the home screen.</p>

        {view.isHost ? (
          <div className="segmented segmented-small visibility" role="group" aria-label="Who can join">
            <button className={view.public ? 'on' : ''} aria-pressed={view.public} onClick={() => run(room.visibility(true))}>
              Public
            </button>
            <button className={!view.public ? 'on' : ''} aria-pressed={!view.public} onClick={() => run(room.visibility(false))}>
              Private
            </button>
          </div>
        ) : (
          <p className="hint visibility-note">
            {view.public ? 'Public room' : 'Private room'}
          </p>
        )}

        <div className={`mini-table mini-table-${n}p`}>
          <div className="mini-felt">
            <strong>{MODE_INFO[view.mode].title}</strong>
            <small>{MODE_INFO[view.mode].detail}</small>
            <small>Timer {view.timer ? `${view.timer}s` : 'off'}</small>
            {empty > 0 && <small>{levelName(view.bots)} bots</small>}
          </div>
          {spots.map((spot, k) => tableSeat(view.seats[(me + k) % n]!, spot))}
        </div>

        <div className="watch-row">
          {view.watchers.length > 0 && (
            <div className="watchers" aria-label="Watching">
              <span className="watchers-label">
                <EyeIcon /> Watching
              </span>
              {view.watchers.map((w) => (
                <span key={w.slot} className={`watcher ${w.isYou ? 'mine' : ''}`}>
                  <i className={`dot ${w.connected ? 'dot-on' : ''}`} title={w.connected ? 'Here' : 'Offline'} />
                  {w.name}
                  {w.isYou && <span className="tag">you</span>}
                  {w.isHost && <span className="tag tag-dim">host</span>}
                  {v.seats[w.slot] && <SeatMic voice={v.seats[w.slot]!} name={w.name} onToggle={() => v.toggleSilence(w.slot)} />}
                  {host && !w.isYou && <HostMenu host={host} slot={w.slot} name={w.name} />}
                </span>
              ))}
            </div>
          )}
          {view.you !== null ? (
            <button className="link-btn watch-btn" onClick={() => run(room.watch())}>
              <EyeIcon /> Watch instead
            </button>
          ) : (
            <p className="hint watch-hint">You're watching. Tap “Sit here” on an open seat to play.</p>
          )}
        </div>

        <VoiceButtons v={v} labelled className="voice-btns-lobby" />

        <p className="hint">
          {empty > 0 ? `Bots fill ${empty === 1 ? 'the open seat' : `the ${empty} open seats`}. ` : 'Everyone is here! '}
          {teams && 'Partners sit across from each other.'}
        </p>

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
                    onClick={() => run(room.settings(m, view.timer, view.bots))}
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
                    onClick={() => run(room.settings(view.mode, t, view.bots))}
                    aria-pressed={view.timer === t}
                  >
                    {t === 0 ? 'Off' : `${t}s`}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset className="field">
              <legend>Bots</legend>
              <div className="segmented">
                {BOT_LEVELS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    className={view.bots === l ? 'on' : ''}
                    onClick={() => run(room.settings(view.mode, view.timer, l))}
                    aria-pressed={view.bots === l}
                  >
                    {levelName(l)}
                  </button>
                ))}
              </div>
            </fieldset>
            <button
              className="btn btn-primary btn-big"
              onClick={() => {
                goFullscreen();
                run(room.start());
              }}
            >
              Start game{empty > 0 ? ` (+${empty} bot${empty > 1 ? 's' : ''})` : ''}
            </button>
          </>
        ) : (
          <p className="waiting">Waiting for {view.seats.find((s) => s.isHost)?.name ?? 'the host'} to start…</p>
        )}
      </div>
    </div>
  );
}

const levelName = (l: string) => l[0]!.toUpperCase() + l.slice(1);

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline-icon">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden style={{ verticalAlign: '-3px', marginRight: 6 }}>
      <circle cx="18" cy="5" r="2.6" fill="currentColor" />
      <circle cx="6" cy="12" r="2.6" fill="currentColor" />
      <circle cx="18" cy="19" r="2.6" fill="currentColor" />
      <path d="M8.3 10.8l7.4-4.3M8.3 13.2l7.4 4.3" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}
