import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { NavigationBar } from 'expo-navigation-bar';
import { useFonts } from 'expo-font';
// Just the two styles the website uses: the package's main entry would pack in every weight.
import { PlayfairDisplay_700Bold } from '@expo-google-fonts/playfair-display/700Bold';
import { PlayfairDisplay_700Bold_Italic } from '@expo-google-fonts/playfair-display/700Bold_Italic';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConfirmHost } from './confirm';
import { GameScreen } from './Game';
import { Home } from './Home';
import { connect, useRoom } from './net';
import { useVoice } from './voice/useVoice';
import { RoomLobby } from './RoomLobby';
import { useInviteCode } from './invite';
import { usePractice, type PracticeSettings } from './practice';
import { initSound } from './sound';
import { getUpdate } from './updates';
import { loadPlayerId, loadServer, loadSettings, saveServer, saveSettings, type Settings } from './storage';
import { C } from './theme';
import { Backdrop } from './ui';

export default function App() {
  const [boot, setBoot] = useState<{ server: string; playerId: string; settings: Settings } | null>(null);
  // The website's serif. If it can't load, the phone's own font stands in.
  const [fontsLoaded, fontError] = useFonts({ PlayfairDisplay_700Bold, PlayfairDisplay_700Bold_Italic });
  useEffect(() => {
    void (async () => {
      const [playerId, server, settings] = await Promise.all([loadPlayerId(), loadServer(), loadSettings()]);
      connect(server, playerId);
      void initSound();
      setBoot({ server, playerId, settings });
    })();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {/* Shown outside a game; the game screen hides both bars while it's up. */}
      <NavigationBar hidden={false} />
      <ConfirmHost />
      {boot && (fontsLoaded || fontError) ? (
        <Main
          // A new server starts everything over, on the new connection.
          key={boot.server}
          server={boot.server}
          settings={boot.settings}
          onServer={(server) => {
            if (server === boot.server) return;
            void saveServer(server);
            connect(server, boot.playerId);
            setBoot({ ...boot, server });
          }}
          onSettings={(settings) => setBoot((b) => b && { ...b, settings })}
        />
      ) : (
        <View style={[styles.fill, styles.center]}>
          <ActivityIndicator color={C.brass} />
        </View>
      )}
    </SafeAreaProvider>
  );
}

function Main({
  server,
  settings,
  onServer,
  onSettings,
}: {
  server: string;
  settings: Settings;
  onServer: (url: string) => void;
  onSettings: (s: Settings) => void;
}) {
  const insets = useSafeAreaInsets();
  const room = useRoom();
  const voice = useVoice(room.view, room.status);

  const [busy, setBusy] = useState(false);
  /** A practice game against bots (a new number starts a new one). */
  const [practice, setPractice] = useState<{ id: number; settings: PracticeSettings } | null>(null);
  // A fix published since this copy of the app: on the main menu, restart into it right away.
  const onMenu = useRef(true);
  useEffect(() => {
    onMenu.current = !room.view && !practice;
  });
  useEffect(() => {
    void getUpdate(() => onMenu.current);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const errorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showError = useCallback((e: string) => {
    setError(e);
    clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setError(null), 4000);
  }, []);

  useEffect(() => {
    // A message for the problem the mic just had (the same as the room's notices below).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (voice.problem === 'denied') showError('The microphone is blocked. Allow it for Domino in the phone’s settings to use voice chat.');
    else if (voice.problem === 'no-mic') showError('No microphone found, so voice chat is off.');
  }, [voice.problem, showError]);

  useEffect(() => {
    if (!room.notice) return;
    showError(room.notice);
    room.clearNotice();
  }, [room.notice, room, showError]);

  const remember = (name: string) => {
    const s = { ...settings, name };
    saveSettings(s);
    onSettings(s);
  };

  const join = async (code: string, name: string) => {
    remember(name);
    setBusy(true);
    const r = await room.join(code, name);
    setBusy(false);
    if (r.ok) clearInvite();
    else showError(r.error);
  };

  // Opened from an invite link. Already in a room (the server put you back in yours): that wins.
  // Otherwise, if we know your name, straight in, like the website; if not, the invite screen asks.
  const [invite, clearInvite] = useInviteCode();
  const autoJoined = useRef<string | null>(null);
  useEffect(() => {
    if (!invite || practice) return;
    if (room.view) return clearInvite();
    if (room.status !== 'online' || !settings.name || autoJoined.current === invite) return;
    autoJoined.current = invite;
    void join(invite, settings.name);
  }, [invite, practice, room.view, room.status, settings.name]); // eslint-disable-line react-hooks/exhaustive-deps

  let screen;
  if (practice) {
    screen = <PracticeGame key={practice.id} settings={practice.settings} onQuit={() => setPractice(null)} onError={showError} />;
  } else if (room.view) {
    screen =
      room.view.phase === 'game' && room.view.game ? (
        <GameScreen room={room} view={room.view} onError={showError} voice={voice} />
      ) : (
        <RoomLobby room={room} view={room.view} server={server} onError={showError} voice={voice} />
      );
  } else {
    screen = (
      <Home
        initialName={settings.name}
        initialBots={settings.bots}
        busy={busy}
        onPractice={(name, bots) => {
          const s = { ...settings, name, bots };
          saveSettings(s);
          onSettings(s);
          setPractice({ id: Date.now(), settings: s });
        }}
        status={room.status}
        server={server}
        onServer={onServer}
        onCreate={async (name) => {
          remember(name);
          setBusy(true);
          const r = await room.create(name, settings.mode, settings.timer);
          setBusy(false);
          if (!r.ok) showError(r.error);
        }}
        onJoin={(code, name) => void join(code, name)}
        inviteCode={invite}
        onDismissInvite={clearInvite}
      />
    );
  }

  return (
    <Backdrop>
      {screen}
      {room.view && room.status !== 'online' && (
        <View style={[styles.banner, { top: insets.top + 4 }]} pointerEvents="none">
          <ActivityIndicator color={C.walnut0} size="small" />
          <Text style={styles.bannerText}>Reconnecting… your seat is kept for you</Text>
        </View>
      )}
      {error && (
        <Pressable style={[styles.toast, { bottom: insets.bottom + 90 }]} onPress={() => setError(null)}>
          <Text style={styles.toastText}>{error}</Text>
        </Pressable>
      )}
    </Backdrop>
  );
}

/** Against bots, on this phone: the same game screen as with friends. */
function PracticeGame({ settings, onQuit, onError }: { settings: PracticeSettings; onQuit: () => void; onError: (e: string) => void }) {
  const { room, view } = usePractice(settings, onQuit);
  return <GameScreen room={room} view={view} onError={onError} practice />;
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: C.walnut1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  banner: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.brass,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  bannerText: { color: C.walnut0, fontWeight: '700' },
  toast: {
    position: 'absolute',
    left: 20,
    right: 20,
    backgroundColor: 'rgba(26,15,8,0.96)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.danger,
    padding: 12,
  },
  toastText: { color: C.cream, textAlign: 'center', fontWeight: '600' },
});
