import { useState } from 'react';
import { BOT_LEVELS, normalizeCode, TIMER_CHOICES, type BotLevel, type Mode } from '@domino/engine';
import type { Settings } from './game/useLocalGame';
import { TileSvg } from './board/TileFace';
import { goFullscreen } from './fullscreen';
import { useInstall } from './install';
import { MODE_INFO } from './modes';
import type { RoomStatus } from './net/useRoom';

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
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [timer, setTimer] = useState(initial.timer);
  const [bots, setBots] = useState<BotLevel>(initial.bots);
  const [code, setCode] = useState('');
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

  return (
    <div className="lobby">
      <div className="lobby-card">
        {logo}
        <p className="tagline">Play with your friends</p>

        {nameField}

        <fieldset className="field">
          <legend>Game</legend>
          <div className="choices">
            {(Object.keys(MODE_INFO) as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`choice ${mode === m ? 'on' : ''}`}
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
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
                className={timer === t ? 'on' : ''}
                onClick={() => setTimer(t)}
                aria-pressed={timer === t}
              >
                {t === 0 ? 'Off' : `${t}s`}
              </button>
            ))}
          </div>
        </fieldset>

        <button
          className="btn btn-primary btn-big"
          disabled={busy || offline}
          onClick={() => {
            goFullscreen();
            onCreate(settings());
          }}
        >
          {offline ? 'Connecting to server…' : busy ? 'Creating…' : 'Create a room'}
        </button>

        <div className="divider">
          <span>or join a friend</span>
        </div>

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

        <InstallApp />
      </div>
    </div>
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
