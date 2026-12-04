import { useState } from 'react';
import type { Mode } from '@domino/engine';
import type { Settings } from './game/useLocalGame';
import { TileSvg } from './board/TileFace';

const MODES: { mode: Mode; title: string; detail: string }[] = [
  { mode: 'draw2', title: '2 players', detail: 'Draw · 8 tiles · first to 100' },
  { mode: 'block4', title: '4 players', detail: 'Block · partners · first to 150' },
];

const TIMERS = [0, 15, 30, 60];

export function Lobby({ initial, onStart }: { initial: Settings; onStart: (s: Settings) => void }) {
  const [name, setName] = useState(initial.name);
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [timer, setTimer] = useState(initial.timer);

  return (
    <div className="lobby">
      <div className="lobby-card">
        <div className="logo" aria-hidden>
          <TileSvg top={6} bottom={6} className="logo-tile tilt-l" />
          <TileSvg top={6} bottom={3} className="logo-tile tilt-r" />
        </div>
        <h1>Domino</h1>
        <p className="tagline">Play with your friends</p>

        <label className="field">
          <span>Your name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={16}
            placeholder="You"
            autoComplete="nickname"
          />
        </label>

        <fieldset className="field">
          <legend>Game</legend>
          <div className="choices">
            {MODES.map((m) => (
              <button
                key={m.mode}
                type="button"
                className={`choice ${mode === m.mode ? 'on' : ''}`}
                onClick={() => setMode(m.mode)}
                aria-pressed={mode === m.mode}
              >
                <strong>{m.title}</strong>
                <small>{m.detail}</small>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>Turn timer</legend>
          <div className="segmented">
            {TIMERS.map((t) => (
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

        <button className="btn btn-primary btn-big" onClick={() => onStart({ name: name.trim(), mode, timer })}>
          Play vs bots
        </button>
        <p className="soon">Online rooms with friends are coming next.</p>
      </div>
    </div>
  );
}
