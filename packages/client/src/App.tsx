import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeCode, TIMER_CHOICES } from '@domino/engine';
import { Lobby } from './Lobby';
import { LocalGame } from './game/LocalGame';
import type { Settings } from './game/useLocalGame';
import { useRoom } from './net/useRoom';
import { useVoice } from './net/useVoice';
import { OnlineGame } from './online/OnlineGame';
import { RoomLobby } from './online/RoomLobby';

const STORAGE_KEY = 'domino.settings';

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '');
    if (s && (s.mode === 'draw2' || s.mode === 'block4')) {
      const out: Settings = { name: '', timer: 30, bots: 'normal', ...s };
      // A clock that's no longer offered (the old 60s) becomes the nearest one there is.
      if (!(TIMER_CHOICES as readonly number[]).includes(out.timer)) {
        out.timer = TIMER_CHOICES.reduce((a, b) => (Math.abs(b - out.timer) < Math.abs(a - out.timer) ? b : a));
      }
      return out;
    }
  } catch {
    /* first visit */
  }
  return { name: '', mode: 'block4', timer: 30, bots: 'normal' };
}

function codeFromUrl(): string | null {
  const c = new URLSearchParams(window.location.search).get('room');
  return c ? normalizeCode(c) || null : null;
}

function setUrlCode(code: string | null) {
  const u = new URL(window.location.href);
  if (code) u.searchParams.set('room', code);
  else u.searchParams.delete('room');
  window.history.replaceState(null, '', u);
}

export function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [practice, setPractice] = useState<number | null>(null);
  const [inviteCode, setInviteCode] = useState<string | null>(codeFromUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const room = useRoom();
  // Voice lives here, beside the room, so it carries on between the room screen and the game.
  const voice = useVoice(room.view, room.status);
  const rejoined = useRef(false);

  const save = useCallback((s: Settings) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    setSettings(s);
  }, []);

  const showError = useCallback((e: string) => {
    setError(e);
    setTimeout(() => setError((cur) => (cur === e ? null : cur)), 4000);
  }, []);

  const join = useCallback(
    async (code: string, s: Settings) => {
      save(s);
      setBusy(true);
      const r = await room.join(code, s.name);
      setBusy(false);
      if (r.ok) {
        setUrlCode(code);
        setInviteCode(null);
      } else showError(r.error);
    },
    [room, save, showError],
  );

  // Opened an invite link and we already know your name: go straight in.
  // (After a refresh the server also puts you back on its own.)
  useEffect(() => {
    if (rejoined.current || room.status !== 'online' || !inviteCode || !settings.name) return;
    rejoined.current = true;
    void join(inviteCode, settings);
  }, [room.status, inviteCode, settings, join]);

  // Bounced out of a room: say why, and drop the stale code from the address bar.
  useEffect(() => {
    if (voice.problem === 'denied') showError('The microphone is blocked. Allow it for this site in your browser settings to use voice chat.');
    else if (voice.problem === 'no-mic') showError('No microphone found, so voice chat is off.');
  }, [voice.problem, showError]);

  useEffect(() => {
    if (!room.notice) return;
    showError(room.notice);
    setUrlCode(null);
    room.clearNotice();
  }, [room.notice, room, showError]);

  // Keep the address bar pointing at the room you're in, so it can be shared or refreshed.
  useEffect(() => {
    if (room.view) setUrlCode(room.view.code);
  }, [room.view?.code]);

  const toast = error && (
    <div className="toast" role="alert" onClick={() => setError(null)}>
      {error}
    </div>
  );
  const connection = room.view && room.status !== 'online' && (
    <div className="conn-banner" role="status">
      <span className="spinner" aria-hidden /> Reconnecting… your seat is kept for you
    </div>
  );

  if (practice !== null) {
    return <LocalGame key={practice} settings={settings} onQuit={() => setPractice(null)} />;
  }

  if (room.view) {
    const leave = () => {
      setUrlCode(null);
      room.leave();
    };
    const api = { ...room, leave };
    return (
      <>
        {room.view.phase === 'game' && room.view.game ? (
          <OnlineGame room={api} view={room.view} voice={voice} onError={showError} />
        ) : (
          <RoomLobby room={api} view={room.view} voice={voice} onError={showError} />
        )}
        {connection}
        {toast}
      </>
    );
  }

  return (
    <>
      <Lobby
        initial={settings}
        inviteCode={inviteCode}
        busy={busy}
        status={room.status}
        onPractice={(s) => {
          save(s);
          setPractice(Date.now());
        }}
        onCreate={async (s) => {
          save(s);
          setBusy(true);
          const r = await room.create(s.name, s.mode, s.timer, true);
          setBusy(false);
          if (!r.ok) showError(r.error);
        }}
        onJoin={join}
        onDismissInvite={() => {
          setInviteCode(null);
          setUrlCode(null);
        }}
      />
      {toast}
    </>
  );
}
