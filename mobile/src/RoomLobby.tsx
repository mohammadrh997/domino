import { useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOT_LEVELS, TIMER_CHOICES, type Mode, type RoomView, type SeatView } from '@domino/engine';
import { MODE_INFO } from './modes';
import type { RoomApi } from './net';
import { C } from './theme';
import { Btn, Card, LinkBtn, Segmented, Tag } from './ui';

const levelName = (l: string) => l[0]!.toUpperCase() + l.slice(1);

/** The room before the game: share the code, pick seats, the host picks settings and starts. */
export function RoomLobby({ room, view, server, onError }: { room: RoomApi; view: RoomView; server: string; onError: (e: string) => void }) {
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState(false);
  const teams = view.mode === 'block4';
  const empty = view.seats.filter((s) => s.kind !== 'human').length;
  const link = `${server}/?room=${view.code}`;
  const me = view.you ?? 0;
  const n = view.seats.length;

  const run = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    if (!r.ok && r.error) onError(r.error);
  };
  const share = () => void Share.share({ message: `Join my domino game! Room ${view.code}\n${link}` }).catch(() => {});
  const copy = async () => {
    await Clipboard.setStringAsync(view.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  const kick = (slot: number, name: string) =>
    Alert.alert(`Remove ${name}?`, 'They can come back with the code.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void run(room.kick(slot)) },
    ]);

  // Seats in table order from where you sit: you first, then the next player (on your right), and so on.
  const where = n === 2 ? ['You sit here', 'Across'] : ['You sit here', 'On your right', 'Across (partner)', 'On your left'];
  const seatRow = (s: SeatView, k: number) => {
    const partner = teams && view.you !== null && s.seat !== me && s.seat % 2 === me % 2;
    return (
      <View key={s.seat} style={[styles.seat, s.isYou && styles.seatMine]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.where}>{view.you !== null ? where[k] : `Seat ${s.seat + 1}`}</Text>
          {s.kind === 'empty' ? (
            <Text style={styles.open}>Open seat{empty > 0 ? ' · a bot plays if nobody sits' : ''}</Text>
          ) : (
            <View style={styles.row}>
              <Text style={[styles.dot, { color: s.connected ? C.ok : C.creamDim }]}>● </Text>
              <Text style={styles.name} numberOfLines={1}>
                {s.name}
              </Text>
              {s.isYou && <Tag text="you" />}
              {partner && <Tag text="partner" />}
              {s.isHost && <Tag text="host" dim />}
            </View>
          )}
        </View>
        {s.kind === 'empty' ? (
          <Btn small title="Sit here" onPress={() => void run(room.seat(s.seat))} />
        ) : view.isHost && !s.isYou ? (
          <LinkBtn title="Remove" onPress={() => kick(s.seat, s.name)} />
        ) : null}
      </View>
    );
  };

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 10, paddingBottom: insets.bottom + 24 }}
    >
      <View style={styles.head}>
        <LinkBtn title="← Leave" onPress={room.leave} />
        <Text style={styles.label}>Room code</Text>
        <View style={{ width: 60 }} />
      </View>
      <Pressable onPress={copy} style={styles.codeRow}>
        {view.code.split('').map((ch, i) => (
          <View key={i} style={styles.codeTile}>
            <Text style={styles.codeChar}>{ch}</Text>
          </View>
        ))}
      </Pressable>
      <View style={[styles.row, { gap: 10, marginTop: 12 }]}>
        <Btn title="Share invite" primary onPress={share} style={{ flex: 1 }} />
        <Btn title={copied ? 'Copied!' : 'Copy code'} onPress={copy} style={{ flex: 1 }} />
      </View>
      <Text style={styles.hint}>Friends type the code on the home screen (app or website), or open the link.</Text>

      <Card style={{ marginTop: 14 }}>
        <View style={styles.tableHead}>
          <Text style={styles.mode}>{MODE_INFO[view.mode].title}</Text>
          <Text style={styles.small}>
            {MODE_INFO[view.mode].detail} · Timer {view.timer ? `${view.timer}s` : 'off'}
            {empty > 0 ? ` · ${levelName(view.bots)} bots` : ''}
          </Text>
        </View>
        {view.seats.map((_, k) => seatRow(view.seats[(me + k) % n]!, k))}

        {view.watchers.length > 0 && (
          <View style={{ marginTop: 10 }}>
            <Text style={styles.label}>👁 Watching</Text>
            {view.watchers.map((w) => (
              <View key={w.slot} style={[styles.row, { marginTop: 4 }]}>
                <Text style={[styles.dot, { color: w.connected ? C.ok : C.creamDim }]}>● </Text>
                <Text style={styles.name}>{w.name}</Text>
                {w.isYou && <Tag text="you" />}
                {w.isHost && <Tag text="host" dim />}
                <View style={{ flex: 1 }} />
                {view.isHost && !w.isYou && <LinkBtn title="Remove" onPress={() => kick(w.slot, w.name)} />}
              </View>
            ))}
          </View>
        )}
        <View style={{ marginTop: 12 }}>
          {view.you !== null ? (
            <LinkBtn title="👁 Watch instead" onPress={() => void run(room.watch())} />
          ) : (
            <Text style={styles.hint}>You're watching. Tap “Sit here” on an open seat to play.</Text>
          )}
        </View>
        <Text style={styles.hint}>
          {empty > 0 ? `Bots fill ${empty === 1 ? 'the open seat' : `the ${empty} open seats`}. ` : 'Everyone is here! '}
          {teams ? 'Partners sit across from each other.' : ''}
        </Text>
      </Card>

      {view.isHost ? (
        <Card style={{ marginTop: 14, gap: 12 }}>
          <View>
            <Text style={styles.label}>Who can join</Text>
            <Segmented
              options={['public', 'private'] as const}
              value={view.public ? 'public' : 'private'}
              onChange={(v) => void run(room.visibility(v === 'public'))}
              label={(v) => (v === 'public' ? 'Public' : 'Private')}
            />
          </View>
          <View>
            <Text style={styles.label}>Game</Text>
            <Segmented
              options={Object.keys(MODE_INFO) as Mode[]}
              value={view.mode}
              onChange={(m) => void run(room.settings(m, view.timer, view.bots))}
              label={(m) => MODE_INFO[m].title}
            />
          </View>
          <View>
            <Text style={styles.label}>Turn timer</Text>
            <Segmented
              options={TIMER_CHOICES}
              value={view.timer as (typeof TIMER_CHOICES)[number]}
              onChange={(t) => void run(room.settings(view.mode, t, view.bots))}
              label={(t) => (t === 0 ? 'Off' : `${t}s`)}
            />
          </View>
          <View>
            <Text style={styles.label}>Bots</Text>
            <Segmented options={BOT_LEVELS} value={view.bots} onChange={(l) => void run(room.settings(view.mode, view.timer, l))} label={levelName} />
          </View>
          <Btn
            primary
            title={`Start game${empty > 0 ? ` (+${empty} bot${empty > 1 ? 's' : ''})` : ''}`}
            onPress={() => void run(room.start())}
          />
        </Card>
      ) : (
        <Text style={[styles.hint, { textAlign: 'center', marginTop: 18 }]}>
          {view.public ? 'Public room' : 'Private room'} · Waiting for {view.seats.find((s) => s.isHost)?.name ?? 'the host'} to start…
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.felt3 },
  row: { flexDirection: 'row', alignItems: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: C.creamDim, fontSize: 13, fontWeight: '700', marginBottom: 6 },
  codeRow: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 6 },
  codeTile: {
    width: 54,
    height: 66,
    borderRadius: 10,
    backgroundColor: C.tileFace,
    borderWidth: 2,
    borderColor: C.tileEdge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeChar: { fontSize: 32, fontWeight: '900', color: C.walnut0 },
  hint: { color: C.creamDim, fontSize: 13, marginTop: 8 },
  small: { color: C.creamDim, fontSize: 12 },
  tableHead: { marginBottom: 8 },
  mode: { color: C.brassHi, fontSize: 18, fontWeight: '800' },
  seat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: 'rgba(244,234,211,0.08)',
  },
  seatMine: { backgroundColor: 'rgba(216,180,106,0.08)', borderRadius: 8, paddingHorizontal: 6 },
  where: { color: C.creamDim, fontSize: 11, marginBottom: 2 },
  open: { color: 'rgba(244,234,211,0.5)', fontStyle: 'italic' },
  dot: { fontSize: 11 },
  name: { color: C.cream, fontWeight: '700', fontSize: 15, flexShrink: 1 },
});
