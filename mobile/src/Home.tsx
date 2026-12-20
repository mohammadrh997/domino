import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { normalizeCode, type RoomSummary } from '@domino/engine';
import { MODE_INFO } from './modes';
import { useRoomList, type RoomStatus } from './net';
import { cleanServer, DEFAULT_SERVER } from './storage';
import { TileImage } from './Tile';
import { C } from './theme';
import { Btn, Card, LinkBtn } from './ui';

/** The first screen: your name, the rooms people are in, join by code, or make your own. */
export function Home({
  initialName,
  busy,
  status,
  server,
  onCreate,
  onJoin,
  onServer,
}: {
  initialName: string;
  busy: boolean;
  status: RoomStatus;
  server: string;
  onCreate: (name: string) => void;
  onJoin: (code: string, name: string) => void;
  onServer: (url: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState('');
  const [askCodeFor, setAskCodeFor] = useState<number | null>(null);
  const [serverOpen, setServerOpen] = useState(false);
  const rooms = useRoomList();
  const asked = rooms?.find((r) => r.id === askCodeFor && !r.public) ?? null;
  const offline = status !== 'online';
  const clean = name.trim();

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.page}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.logo}>
          <View style={{ transform: [{ rotate: '-12deg' }] }}>
            <TileImage top={6} bottom={6} width={34} />
          </View>
          <View style={{ transform: [{ rotate: '10deg' }], marginLeft: 6 }}>
            <TileImage top={6} bottom={3} width={34} />
          </View>
        </View>
        <Text style={styles.h1}>Domino</Text>
        <Text style={styles.tagline}>Play with your friends</Text>

        <Card style={{ marginTop: 18 }}>
          <Text style={styles.label}>Your name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            maxLength={16}
            placeholder="So your friends know it's you"
            placeholderTextColor="rgba(244,234,211,0.35)"
            style={styles.input}
            autoCorrect={false}
          />

          <View style={styles.roomsHead}>
            <Text style={styles.label}>Rooms</Text>
            {rooms && rooms.length > 0 && <Text style={styles.small}>{rooms.length} open</Text>}
          </View>
          {rooms === null ? null : rooms.length === 0 ? (
            <Text style={styles.empty}>No rooms right now. Create one and invite your friends.</Text>
          ) : (
            rooms.map((r) => (
              <OpenRoom
                key={r.id}
                room={r}
                disabled={busy || offline || !clean}
                onPress={() => {
                  if (r.code) onJoin(r.code, clean);
                  else setAskCodeFor(r.id);
                }}
              />
            ))
          )}

          <View style={styles.joinRow}>
            <TextInput
              value={code}
              onChangeText={(t) => setCode(normalizeCode(t).slice(0, 4))}
              placeholder="CODE"
              placeholderTextColor="rgba(244,234,211,0.35)"
              autoCapitalize="characters"
              autoCorrect={false}
              style={[styles.input, styles.codeInput]}
              onSubmitEditing={() => code.length === 4 && clean && onJoin(code, clean)}
            />
            <Btn title="Join" onPress={() => onJoin(code, clean)} disabled={busy || offline || code.length < 4 || !clean} />
          </View>
          {asked && (
            <Text style={styles.hint}>🔒 {asked.host ? `${asked.host}'s` : 'That'} room is private: ask them for the code.</Text>
          )}
          {!clean && <Text style={styles.hint}>Type your name first.</Text>}

          <Btn
            title={offline ? 'Connecting to server…' : busy ? 'Creating…' : '+ Create a room'}
            primary
            onPress={() => onCreate(clean)}
            disabled={busy || offline || !clean}
            style={{ marginTop: 16 }}
          />
        </Card>

        <Pressable onPress={() => setServerOpen(true)} style={styles.serverLine} hitSlop={8}>
          <Text style={styles.serverText} numberOfLines={1}>
            <Text style={{ color: offline ? C.danger : C.ok }}>● </Text>
            {server.replace(/^https?:\/\//, '')} · change
          </Text>
        </Pressable>
      </ScrollView>
      <ServerDialog
        open={serverOpen}
        server={server}
        onClose={() => setServerOpen(false)}
        onSave={(url) => {
          setServerOpen(false);
          onServer(url);
        }}
      />
    </KeyboardAvoidingView>
  );
}

function OpenRoom({ room: r, disabled, onPress }: { room: RoomSummary; disabled: boolean; onPress: () => void }) {
  const full = r.players >= r.seats;
  const state = r.phase === 'game' ? 'Playing' : full ? 'Full' : 'Waiting';
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.room, pressed && { opacity: 0.7 }, disabled && { opacity: 0.6 }]}>
      <View style={styles.roomTop}>
        <Text style={styles.roomName} numberOfLines={1}>
          {r.public ? '🌐 ' : '🔒 '}
          {r.host ? `${r.host}'s room` : 'Room'}
        </Text>
        <Text style={styles.roomMode}>{MODE_INFO[r.mode].title}</Text>
      </View>
      <Text style={styles.people} numberOfLines={1}>
        {r.table.map((p) => (p ? `${p.name}${p.bot ? ' (bot)' : ''}` : 'open')).join(' · ')}
      </Text>
      <Text style={[styles.roomState, r.phase === 'game' && { color: C.brassHi }]}>
        {state} · {r.timer ? `${r.timer}s turns` : 'no timer'}
        {r.watchers > 0 ? ` · ${r.watchers} watching` : ''}
      </Text>
    </Pressable>
  );
}

/** Which game server to play on: the usual one, or your own. */
function ServerDialog({
  open,
  server,
  onClose,
  onSave,
}: {
  open: boolean;
  server: string;
  onClose: () => void;
  onSave: (url: string) => void;
}) {
  const [text, setText] = useState(server);
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} onShow={() => setText(server)}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable onPress={() => {}}>
          <Card>
            <Text style={styles.dialogTitle}>Game server</Text>
            <Text style={styles.hint}>Everyone you play with must be on the same server.</Text>
            <TextInput
              value={text}
              onChangeText={setText}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[styles.input, { marginTop: 10 }]}
              placeholder={DEFAULT_SERVER}
              placeholderTextColor="rgba(244,234,211,0.35)"
            />
            <View style={styles.dialogRow}>
              <LinkBtn title="Use the usual one" onPress={() => onSave(DEFAULT_SERVER)} />
              <Btn title="Save" primary small onPress={() => onSave(cleanServer(text))} />
            </View>
          </Card>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.felt3 },
  content: { paddingHorizontal: 18 },
  logo: { flexDirection: 'row', justifyContent: 'center' },
  h1: { color: C.brassHi, fontSize: 40, fontWeight: '800', textAlign: 'center', marginTop: 10, fontStyle: 'italic', fontFamily: 'serif' },
  tagline: { color: C.creamDim, textAlign: 'center', marginTop: 2 },
  label: { color: C.creamDim, fontSize: 13, fontWeight: '700', marginBottom: 6 },
  small: { color: C.creamDim, fontSize: 12 },
  input: {
    backgroundColor: 'rgba(0,0,0,0.3)',
    color: C.cream,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  roomsHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 18 },
  empty: { color: C.creamDim, fontStyle: 'italic', marginBottom: 4 },
  room: {
    backgroundColor: 'rgba(244,234,211,0.06)',
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.2)',
  },
  roomTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  roomName: { color: C.cream, fontWeight: '700', fontSize: 15, flexShrink: 1 },
  roomMode: { color: C.brassHi, fontSize: 12, fontWeight: '700' },
  people: { color: C.creamDim, fontSize: 13, marginTop: 3 },
  roomState: { color: C.creamDim, fontSize: 12, marginTop: 2 },
  joinRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  codeInput: { flex: 1, minWidth: 0, letterSpacing: 6, fontWeight: '800', textAlign: 'center' },
  hint: { color: C.creamDim, fontSize: 13, marginTop: 8 },
  serverLine: { marginTop: 18, alignSelf: 'center' },
  serverText: { color: 'rgba(244,234,211,0.5)', fontSize: 12 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 18 },
  dialogTitle: { color: C.cream, fontSize: 18, fontWeight: '800', marginBottom: 4 },
  dialogRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 },
});
