import { useRef, useState } from 'react';
import { BOT_LEVELS, normalizeCode, type BotLevel, type Mode, type RoomSummary } from '@domino/engine';
import type { Settings } from './game/useLocalGame';
import { TileSvg } from './board/TileFace';
import { goFullscreen } from './fullscreen';
import { useInstall } from './install';
import { MODE_INFO } from './modes';
import { useRoomList, type RoomStatus } from './net/useRoom';

interface Props {
  initial: Settings;
  /** Code from an invite link, if the page was opened from one. */
  inviteCode: string | null;
  busy: boolean;
  status: RoomStatus;
  onPractice: (s: Settings) => void;
  onCreate: (s: Settings) => void;
  onJoin: (code: string, s: Settings) => void;
  onDismissInvite: () => void;
}

/** The first screen: your name, then create a room, join one, or practise against bots. */
export function Lobby({ initial, inviteCode, busy, status, onPractice, onCreate, onJoin, onDismissInvite }: Props) {
  const [name, setName] = useState(initial.name);
  // The game and the clock are picked in the room; a new room starts with the ones used last time.
  const mode: Mode = initial.mode;
  const timer = initial.timer;
  const [bots, setBots] = useState<BotLevel>(initial.bots);
  const [code, setCode] = useState('');
  /** A private room someone tapped: the code box asks for its code. */
  const [askCodeFor, setAskCodeFor] = useState<number | null>(null);
  const rooms = useRoomList();
  /** Still private and still there: once it turns public or closes, the note goes. */
  const asked = rooms?.find((r) => r.id === askCodeFor && !r.public) ?? null;
  const codeInput = useRef<HTMLInputElement>(null);
  const settings = (): Settings => ({ name: name.trim(), mode, timer, bots });
  const offline = status !== 'online';

  const nameField = (
    <label className="field">
      <span>Your name</span>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={16}
        placeholder="So your friends know it's you"
        autoComplete="nickname"
        autoFocus={!!inviteCode && !name}
      />
    </label>
  );

  const logo = (
    <>
      <div className="logo" aria-hidden>
        <TileSvg top={6} bottom={6} className="logo-tile tilt-l" />
        <TileSvg top={6} bottom={3} className="logo-tile tilt-r" />
      </div>
      <h1>Domino</h1>
    </>
  );

  // Opened from a friend's link: just ask for a name.
  if (inviteCode) {
    return (
      <div className="lobby">
        <div className="lobby-card">
          {logo}
          <p className="tagline">
            You're invited to room <strong className="inline-code">{inviteCode}</strong>
          </p>
          {nameField}
          <button
            className="btn btn-primary btn-big"
            disabled={busy || offline}
            onClick={() => {
              goFullscreen();
              onJoin(inviteCode, settings());
            }}
          >
            {offline ? 'Connecting…' : busy ? 'Joining…' : 'Join game'}
          </button>
          <p className="soon">
            <button className="link-btn" onClick={onDismissInvite}>
              Go to the main menu instead
            </button>
          </p>
        </div>
      </div>
    );
  }

  const practice = (
    <div className="practice">
      <button
        className="link-btn"
        onClick={() => {
          goFullscreen();
          onPractice(settings());
        }}
      >
        Practice against bots →
      </button>
      <div className="segmented segmented-small" role="group" aria-label="Bot difficulty">
        {BOT_LEVELS.map((l) => (
          <button key={l} type="button" className={bots === l ? 'on' : ''} onClick={() => setBots(l)} aria-pressed={bots === l}>
            {l[0]!.toUpperCase() + l.slice(1)}
          </button>
        ))}
      </div>
    </div>
  );

  // The home page: the rooms people are in, join by code, or make your own.
  return (
    <div className="lobby">
      <div className="lobby-card home-card">
        {logo}
        <p className="tagline">Play with your friends</p>

        {nameField}

        <div className="rooms-head">
          <span>Rooms</span>
          {rooms && rooms.length > 0 && <small>{rooms.length} open</small>}
        </div>
        <OpenRooms
          list={rooms}
          disabled={busy || offline}
          onJoin={(r) => {
            if (r.code) {
              goFullscreen();
              onJoin(r.code, settings());
            } else {
              setAskCodeFor(r.id);
              codeInput.current?.focus();
            }
          }}
        />

        <form
          className="join-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (normalizeCode(code)) {
              goFullscreen();
              onJoin(normalizeCode(code), settings());
            }
          }}
        >
          <input
            ref={codeInput}
            value={code}
            onChange={(e) => setCode(normalizeCode(e.target.value).slice(0, 4))}
            placeholder="CODE"
            aria-label="Room code"
            autoCapitalize="characters"
            className="code-input"
          />
          <button className="btn" type="submit" disabled={busy || offline || normalizeCode(code).length < 4}>
            Join
          </button>
        </form>
        {asked && (
          <p className="hint ask-code">
            <LockIcon /> {asked.host ? `${asked.host}'s` : 'That'} room is private: ask them for the code.
          </p>
        )}

        <button
          className="btn btn-primary btn-big create-btn"
          disabled={busy || offline}
          onClick={() => {
            goFullscreen();
            onCreate(settings());
          }}
        >
          {offline ? 'Connecting to server…' : busy ? 'Creating…' : '+ Create a room'}
        </button>

        {practice}

        <InstallApp />
      </div>
    </div>
  );
}

/** Rooms people are in right now. Public ones join with a tap; private ones need their code. */
function OpenRooms({ list, disabled, onJoin }: { list: RoomSummary[] | null; disabled: boolean; onJoin: (r: RoomSummary) => void }) {
  if (list === null) return null;
  if (list.length === 0) return <p className="open-rooms-empty">No rooms right now. Create one and invite your friends.</p>;
  return (
    <ul className="open-rooms" aria-label="Open rooms">
      {list.map((r) => {
        const full = r.players >= r.seats;
        const state = r.phase === 'game' ? 'Playing' : full ? 'Full' : 'Waiting';
        return (
          <li key={r.id}>
            <button className="open-room" disabled={disabled} onClick={() => onJoin(r)}>
              <span className="open-room-name">
                {r.public ? <GlobeIcon /> : <LockIcon />}
                {r.host ? `${r.host}'s room` : 'Room'}
              </span>
              <span className="open-room-mode">{MODE_INFO[r.mode].title}</span>
              <span className="open-room-people">
                {r.table.map((p, i) =>
                  p ? (
                    <span key={i} className={`person ${p.bot ? 'person-bot' : ''}`}>
                      {p.name}
                      {p.bot && <small> bot</small>}
                    </span>
                  ) : (
                    <span key={i} className="person person-open">
                      open
                    </span>
                  ),
                )}
              </span>
              <span className={`open-room-state ${r.phase === 'game' ? 'playing' : ''}`}>
                {state} · {r.timer ? `${r.timer}s turns` : 'no timer'}
                {r.watchers > 0 && ` · ${r.watchers} watching`}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-label="private" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline-icon">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-label="public" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline-icon">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </svg>
  );
}

/** Put the game on the home screen: Android gets the real prompt, iPhone gets the two steps. */
function InstallApp() {
  const option = useInstall();
  const [showSteps, setShowSteps] = useState(false);
  if (option.kind === 'none') return null;
  return (
    <div className="install">
      {option.kind === 'prompt' ? (
        <button className="btn install-btn" onClick={option.install}>
          <InstallIcon /> Install the app
        </button>
      ) : (
        <>
          <button className="link-btn install-btn" onClick={() => setShowSteps((v) => !v)} aria-expanded={showSteps}>
            <InstallIcon /> Add to your home screen
          </button>
          {showSteps && (
            <p className="install-steps">
              Tap <ShareIcon /> <strong>Share</strong> at the bottom of Safari, then <strong>Add to Home Screen</strong>.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function InstallIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6" y="2" width="12" height="20" rx="2.5" />
      <path d="M12 7v7m-3-3 3 3 3-3M10 18h4" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-label="the Share icon" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline-icon">
      <path d="M12 3v12M8 7l4-4 4 4M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" />
    </svg>
  );
}
