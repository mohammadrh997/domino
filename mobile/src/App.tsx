import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GameScreen } from './Game';
import { Home } from './Home';
import { connect, useRoom } from './net';
import { RoomLobby } from './RoomLobby';
import { initSound } from './sound';
import { loadPlayerId, loadServer, loadSettings, saveServer, saveSettings, type Settings } from './storage';
import { C } from './theme';

export default function App() {
  const [boot, setBoot] = useState<{ server: string; playerId: string; settings: Settings } | null>(null);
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
      {boot ? (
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showError = useCallback((e: string) => {
    setError(e);
    clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setError(null), 4000);
  }, []);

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

  let screen;
  if (room.view) {
    screen =
      room.view.phase === 'game' && room.view.game ? (
        <GameScreen room={room} view={room.view} onError={showError} />
      ) : (
        <RoomLobby room={room} view={room.view} server={server} onError={showError} />
      );
  } else {
    screen = (
      <Home
        initialName={settings.name}
        busy={busy}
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
        onJoin={async (code, name) => {
          remember(name);
          setBusy(true);
          const r = await room.join(code, name);
          setBusy(false);
          if (!r.ok) showError(r.error);
        }}
      />
    );
  }

  return (
    <View style={styles.fill}>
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
    </View>
  );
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
