import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOT_LEVELS, normalizeCode, type BotLevel, type RoomSummary } from '@domino/engine';
import { MODE_INFO } from './modes';
import { useRoomList, type RoomStatus } from './net';
import { cleanServer, DEFAULT_SERVER } from './storage';
import { TileImage } from './Tile';
import { C, F } from './theme';
import { Btn, Card, LinkBtn, Segmented, styles as ui } from './ui';

/** The first screen: your name, the rooms people are in, join by code, or make your own. */
export function Home({
  initialName,
  initialBots,
  busy,
  status,
  server,
  onCreate,
  onJoin,
  onServer,
  onPractice,
  inviteCode,
  onDismissInvite,
}: {
  initialName: string;
  initialBots: BotLevel;
  busy: boolean;
  status: RoomStatus;
  server: string;
  onCreate: (name: string) => void;
  onJoin: (code: string, name: string) => void;
  onServer: (url: string) => void;
  /** Play against bots on this phone (no connection needed). */
  onPractice: (name: string, bots: BotLevel) => void;
  /** Opened from a friend's invite link: just ask for a name. */
  inviteCode: string | null;
  onDismissInvite: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState('');
  const [bots, setBots] = useState<BotLevel>(initialBots);
  const [askCodeFor, setAskCodeFor] = useState<number | null>(null);
  const [serverOpen, setServerOpen] = useState(false);
  const rooms = useRoomList();
  const asked = rooms?.find((r) => r.id === askCodeFor && !r.public) ?? null;
  const offline = status !== 'online';
  const clean = name.trim();

  const logo = (
    <>
      <View style={styles.logo}>
        <View style={{ transform: [{ rotate: '-12deg' }] }}>
          <TileImage top={6} bottom={6} width={40} />
        </View>
        <View style={{ transform: [{ rotate: '10deg' }, { translateY: 4 }], marginLeft: 5 }}>
          <TileImage top={6} bottom={3} width={40} />
        </View>
      </View>
      <Text style={styles.h1}>Domino</Text>
    </>
  );

  const nameField = (
    <>
      <Text style={styles.label}>Your name</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        maxLength={16}
        placeholder="So your friends know it's you"
        placeholderTextColor="rgba(244,234,211,0.35)"
        style={styles.input}
        autoCorrect={false}
        autoFocus={!!inviteCode && !initialName}
      />
    </>
  );

  // Opened from a friend's link: just ask for a name.
  if (inviteCode) {
    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          style={styles.page}
          contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
        >
          <Card>
            {logo}
            <Text style={styles.tagline}>
              You’re invited to room <Text style={styles.inviteCode}>{inviteCode}</Text>
            </Text>
            {nameField}
            <Btn
              title={offline ? 'Connecting…' : busy ? 'Joining…' : 'Join game'}
              primary
              onPress={() => onJoin(inviteCode, clean)}
              disabled={busy || offline}
              style={{ marginTop: 18 }}
            />
            <View style={styles.practice}>
              <Pressable onPress={onDismissInvite} hitSlop={8}>
                {({ pressed }) => <Text style={[styles.practiceLink, pressed && { opacity: 0.6 }]}>Go to the main menu instead</Text>}
              </Pressable>
            </View>
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.page}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Card>
          {logo}
          <Text style={styles.tagline}>Play with your friends</Text>

          {nameField}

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
                disabled={busy || offline}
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
              onSubmitEditing={() => code.length === 4 && onJoin(code, clean)}
            />
            <Btn title="Join" onPress={() => onJoin(code, clean)} disabled={busy || offline || code.length < 4} />
          </View>
          {asked && (
            <Text style={styles.hint}>🔒 {asked.host ? `${asked.host}'s` : 'That'} room is private: ask them for the code.</Text>
          )}

          <Btn
            title={offline ? 'Connecting to server…' : busy ? 'Creating…' : '+ Create a room'}
            primary
            onPress={() => onCreate(clean)}
            disabled={busy || offline}
            style={{ marginTop: 16 }}
          />

          <View style={styles.practice}>
            <Pressable onPress={() => onPractice(clean, bots)} hitSlop={8}>
              {({ pressed }) => <Text style={[styles.practiceLink, pressed && { opacity: 0.6 }]}>Practice against bots →</Text>}
            </Pressable>
            <Segmented small options={BOT_LEVELS} value={bots} onChange={setBots} label={(l) => l[0]!.toUpperCase() + l.slice(1)} />
          </View>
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
  page: { flex: 1 },
  // The card sits in the middle of the screen, like the website's.
  content: { paddingHorizontal: 18, flexGrow: 1, justifyContent: 'center' },
  logo: { flexDirection: 'row', justifyContent: 'center' },
  h1: {
    color: C.brassHi,
    fontSize: 42,
    fontFamily: F.serif,
    letterSpacing: 0.8,
    textAlign: 'center',
    marginTop: 8,
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 0,
  },
  tagline: { color: C.creamDim, fontFamily: F.serifItalic, fontSize: 16, textAlign: 'center', marginTop: 2, marginBottom: 24 },
  label: ui.label,
  small: { color: C.creamDim, fontSize: 12 },
  input: ui.input,
  roomsHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 18 },
  empty: {
    color: C.creamDim,
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 20,
    paddingHorizontal: 16,
    backgroundColor: 'rgba(0,0,0,0.2)',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(216,180,106,0.25)',
    borderRadius: 14,
    overflow: 'hidden',
  },
  room: {
    backgroundColor: 'rgba(244,234,211,0.06)',
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.2)',
  },
  roomTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  roomName: { color: C.cream, fontFamily: F.serif, fontSize: 16, flexShrink: 1 },
  roomMode: { color: C.brassHi, fontSize: 12, fontWeight: '700' },
  people: { color: C.creamDim, fontSize: 13, marginTop: 3 },
  roomState: { color: C.creamDim, fontSize: 12, marginTop: 2 },
  practice: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 16 },
  practiceLink: { color: C.cream, fontSize: 14 },
  inviteCode: { color: C.brassHi, fontFamily: F.serif, letterSpacing: 2 },
  joinRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  codeInput: { flex: 1, minWidth: 0, letterSpacing: 6, fontWeight: '800', textAlign: 'center' },
  hint: { color: C.creamDim, fontSize: 13, marginTop: 8 },
  serverLine: { marginTop: 18, alignSelf: 'center' },
  serverText: { color: 'rgba(244,234,211,0.5)', fontSize: 12 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 18 },
  dialogTitle: { color: C.cream, fontSize: 18, fontWeight: '800', marginBottom: 4 },
  dialogRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 },
});
