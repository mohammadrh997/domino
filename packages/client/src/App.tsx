import { useState } from 'react';
import { Lobby } from './Lobby';
import { Game } from './game/Game';
import type { Settings } from './game/useLocalGame';

const STORAGE_KEY = 'domino.settings';

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '');
    if (s && (s.mode === 'draw2' || s.mode === 'block4')) return { name: '', timer: 30, ...s };
  } catch {
    /* first visit */
  }
  return { name: '', mode: 'block4', timer: 30 };
}

export function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [playing, setPlaying] = useState(false);
  const [gameId, setGameId] = useState(0);

  if (!playing) {
    return (
      <Lobby
        initial={settings}
        onStart={(s) => {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
          setSettings(s);
          setGameId((n) => n + 1);
          setPlaying(true);
        }}
      />
    );
  }
  return <Game key={gameId} settings={settings} onQuit={() => setPlaying(false)} />;
}
