import { SeatMic, seatVoices, VoiceButtons } from './VoiceButtons';
import { mySlot, type VoiceApi } from './voice/useVoice';
import { useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOT_LEVELS, TIMER_CHOICES, type Mode, type RoomView, type SeatView } from '@domino/engine';
import { confirm } from './confirm';
import { MODE_INFO } from './modes';
import type { RoomApi } from './net';
import { C, F, TEX } from './theme';
import { Btn, Card, LinkBtn, Segmented, Tag, Texture, styles as ui } from './ui';

const levelName = (l: string) => l[0]!.toUpperCase() + l.slice(1);

/** The room before the game, laid out like the website: share the link, pick a seat at the table, the host sets up and starts. */
export function RoomLobby({
  room,
  view,
  server,
  onError,
  voice,
}: {
  room: RoomApi;
  view: RoomView;
  server: string;
  onError: (e: string) => void;
  voice: VoiceApi;
}) {
  const voices = seatVoices(voice, view);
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
    await Clipboard.setStringAsync(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  /** The host's ⋯ beside someone: mute their mic, or take them out of the room. */
  const hostMenu = (slot: number, name: string, muted: boolean, corner = false) =>
    view.isHost ? (
      <Pressable
        hitSlop={8}
        style={[styles.menuBtn, muted && styles.menuBtnMuted, corner && styles.menuCorner]}
        onPress={() =>
          confirm({
            title: name,
            message: muted ? 'You muted their mic.' : undefined,
            cancel: 'Close',
            choices: [
              { text: muted ? `Let ${name} talk` : `Mute ${name}`, onPress: () => void run(room.mute(slot, !muted)) },
              {
                text: 'Remove from room',
                onPress: () =>
                  confirm({
                    title: `Remove ${name}?`,
                    message: 'They can come back with the code.',
                    choices: [{ text: 'Remove', primary: true, onPress: () => void run(room.kick(slot)) }],
                  }),
              },
            ],
          })
        }
      >
        <Text style={styles.menuText}>{muted ? '🔇' : '⋯'}</Text>
      </Pressable>
    ) : null;

  const tableSeat = (s: SeatView) => {
    // Watchers have no partner: the table is just drawn from seat 0's side for them.
    const partner = teams && view.you !== null && s.seat !== me && s.seat % 2 === me % 2;
    if (s.kind === 'empty')
      return (
        <View style={[styles.seat, styles.seatOpen]}>
          <Text style={styles.openText}>Open seat</Text>
          <Btn small title="Sit here" onPress={() => void run(room.seat(s.seat))} />
          {partner && <Tag text="partner" />}
        </View>
      );
    return (
      <View style={[styles.seat, s.isYou && styles.seatMine]}>
        <View style={styles.nameRow}>
          <View style={[styles.dot, s.connected && styles.dotOn]} />
          <Text style={styles.name} numberOfLines={1}>
            {s.name}
          </Text>
          {voices[s.seat] && <SeatMic voice={voices[s.seat]!} onToggle={() => voice.toggleSilence(s.seat)} />}
        </View>
        {(s.isYou || partner || s.isHost) && (
          <View style={styles.tags}>
            {s.isYou && <Tag text="you" />}
            {partner && <Tag text="partner" />}
            {s.isHost && <Tag text="host" dim />}
          </View>
        )}
        {/* On the seat's corner, so the name keeps its room. */}
        {!s.isYou && hostMenu(s.seat, s.name, s.hostMuted, true)}
      </View>
    );
  };

  // Seats around a little table, from where you sit: you at the bottom, the next player on your right.
  const spots: readonly string[] = n === 2 ? ['bottom', 'top'] : ['bottom', 'right', 'top', 'left'];
  const at = (spot: string) => {
    const k = spots.indexOf(spot);
    return k < 0 ? null : tableSeat(view.seats[(me + k) % n]!);
  };

  const felt = (
    <View style={styles.felt}>
      <Texture source={TEX.felt} />
      <Text style={styles.feltTitle}>{MODE_INFO[view.mode].title}</Text>
      <Text style={styles.feltSmall}>{MODE_INFO[view.mode].detail}</Text>
      <Text style={styles.feltSmall}>Timer {view.timer ? `${view.timer}s` : 'off'}</Text>
      {empty > 0 && <Text style={styles.feltSmall}>{levelName(view.bots)} bots</Text>}
    </View>
  );

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={{ padding: 12, paddingTop: insets.top + 10, paddingBottom: insets.bottom + 24 }}
    >
      <Card>
        <View style={styles.head}>
          <LinkBtn title="← Leave" onPress={room.leave} />
          <Text style={styles.roomLabel}>ROOM CODE</Text>
        </View>
        <Pressable onPress={copy} style={styles.codeRow}>
          {view.code.split('').map((ch, i) => (
            <View key={i} style={styles.codeTile}>
              <Text style={styles.codeChar}>{ch}</Text>
            </View>
          ))}
        </Pressable>
        <View style={[styles.row, { gap: 10, marginTop: 14 }]}>
          <Btn title="Share invite" primary onPress={share} style={{ flex: 1.4 }} />
          <Btn title={copied ? 'Copied!' : 'Copy link'} onPress={copy} style={{ flex: 1 }} />
        </View>
        <Text style={[styles.hint, styles.center]}>Friends open the link, or type the code on the home screen.</Text>

        {view.isHost ? (
          <View style={styles.visibility}>
            <Segmented
              options={['public', 'private'] as const}
              value={view.public ? 'public' : 'private'}
              onChange={(v) => void run(room.visibility(v === 'public'))}
              label={(v) => (v === 'public' ? 'Public' : 'Private')}
            />
          </View>
        ) : (
          <Text style={[styles.hint, styles.center]}>{view.public ? 'Public room' : 'Private room'}</Text>
        )}

        {/* The table: partner (or the other player) at the top, you at the bottom, left and right beside it. */}
        <View style={styles.table}>
          <View style={styles.tableRow}>
            <View style={styles.side} />
            <View style={styles.middle}>{at('top')}</View>
            <View style={styles.side} />
          </View>
          {n === 2 ? (
            // Two players: no side seats, so the table gets the whole width.
            <View style={styles.wideFelt}>{felt}</View>
          ) : (
            <View style={styles.tableRow}>
              <View style={styles.side}>{at('left')}</View>
              <View style={styles.middle}>{felt}</View>
              <View style={styles.side}>{at('right')}</View>
            </View>
          )}
          <View style={styles.tableRow}>
            <View style={styles.side} />
            <View style={styles.middle}>{at('bottom')}</View>
            <View style={styles.side} />
          </View>
        </View>

        {view.watchers.length > 0 && (
          <View style={styles.watchers}>
            <Text style={styles.watchersLabel}>👁 Watching</Text>
            {view.watchers.map((w) => (
              <View key={w.slot} style={[styles.watcher, w.isYou && styles.seatMine]}>
                <View style={[styles.dot, w.connected && styles.dotOn]} />
                <Text style={styles.watcherName} numberOfLines={1}>
                  {w.name}
                </Text>
                {w.isYou && <Tag text="you" />}
                {w.isHost && <Tag text="host" dim />}
                {voices[w.slot] && <SeatMic voice={voices[w.slot]!} onToggle={() => voice.toggleSilence(w.slot)} />}
                {!w.isYou && hostMenu(w.slot, w.name, w.hostMuted)}
              </View>
            ))}
          </View>
        )}
        <View style={{ alignItems: 'center', marginTop: 12 }}>
          {view.you !== null ? (
            <Pressable onPress={() => void run(room.watch())} hitSlop={10}>
              {({ pressed }) => <Text style={[styles.quietLink, pressed && { opacity: 0.6 }]}>👁 Watch instead</Text>}
            </Pressable>
          ) : (
            <Text style={[styles.hint, styles.center]}>You’re watching. Tap “Sit here” on an open seat to play.</Text>
          )}
        </View>
        <VoiceButtons v={voice} slot={mySlot(view)} labelled style={styles.voice} />
        <Text style={[styles.hint, styles.center]}>
          {empty > 0 ? `Bots fill ${empty === 1 ? 'the open seat' : `the ${empty} open seats`}. ` : 'Everyone is here! '}
          {teams ? 'Partners sit across from each other.' : ''}
        </Text>

        {view.isHost ? (
          <View style={{ gap: 14, marginTop: 16 }}>
            <View>
              <Text style={styles.legend}>GAME</Text>
              <View style={[styles.row, { gap: 10, alignItems: 'stretch' }]}>
                {(Object.keys(MODE_INFO) as Mode[]).map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => void run(room.settings(m, view.timer, view.bots))}
                    style={[styles.choice, view.mode === m && styles.choiceOn]}
                  >
                    <Text style={styles.choiceTitle}>{MODE_INFO[m].title}</Text>
                    <Text style={styles.choiceSmall}>{MODE_INFO[m].detail}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            <View>
              <Text style={styles.legend}>TURN TIMER</Text>
              <Segmented
                options={TIMER_CHOICES}
                value={view.timer as (typeof TIMER_CHOICES)[number]}
                onChange={(t) => void run(room.settings(view.mode, t, view.bots))}
                label={(t) => (t === 0 ? 'Off' : `${t}s`)}
              />
            </View>
            <View>
              <Text style={styles.legend}>BOTS</Text>
              <Segmented options={BOT_LEVELS} value={view.bots} onChange={(l) => void run(room.settings(view.mode, view.timer, l))} label={levelName} />
            </View>
            <Btn
              primary
              title={`Start game${empty > 0 ? ` (+${empty} bot${empty > 1 ? 's' : ''})` : ''}`}
              onPress={() => void run(room.start())}
            />
          </View>
        ) : (
          <Text style={styles.waiting}>Waiting for {view.seats.find((s) => s.isHost)?.name ?? 'the host'} to start…</Text>
        )}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  voice: { justifyContent: 'center', marginTop: 12 },
  page: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  center: { textAlign: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roomLabel: { color: C.brass, fontSize: 12, letterSpacing: 1.6, fontFamily: F.serif },
  codeRow: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 12 },
  codeTile: {
    width: 50,
    height: 62,
    borderRadius: 10,
    backgroundColor: C.tileFace,
    borderWidth: 2,
    borderColor: C.tileEdge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeChar: { fontSize: 32, fontFamily: F.serif, color: C.walnut0 },
  hint: { color: C.creamDim, fontSize: 13, marginTop: 8 },
  quietLink: { color: C.cream, fontSize: 13 },
  visibility: { alignSelf: 'center', width: 220, marginTop: 12 },

  table: { marginTop: 16, gap: 6 },
  tableRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  side: { flex: 1, alignItems: 'center', minWidth: 0 },
  middle: { flex: 1.1, alignItems: 'center', minWidth: 0 },
  wideFelt: { alignSelf: 'center', width: '100%', maxWidth: 260 },
  felt: {
    alignSelf: 'stretch',
    minHeight: 100,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    borderRadius: 16,
    backgroundColor: C.felt2,
    borderWidth: 2,
    borderColor: 'rgba(216,180,106,0.45)',
    overflow: 'hidden',
  },
  feltTitle: { color: C.cream, fontSize: 18, fontFamily: F.serif, marginBottom: 2 },
  feltSmall: { color: C.creamDim, fontSize: 11, textAlign: 'center' },
  seat: {
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    paddingVertical: 6,
    paddingHorizontal: 7,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
  },
  seatOpen: { borderStyle: 'dashed', backgroundColor: 'rgba(0,0,0,0.15)' },
  seatMine: { borderColor: C.brass },
  openText: { color: C.creamDim, fontStyle: 'italic', fontSize: 13 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%' },
  name: { color: C.cream, fontWeight: '700', fontSize: 13, flexShrink: 1 },
  tags: { flexDirection: 'row', gap: 4, flexWrap: 'wrap', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: 'rgba(244,234,211,0.3)' },
  dotOn: { backgroundColor: C.ok },
  menuBtn: {
    minWidth: 24,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  menuCorner: { position: 'absolute', top: -9, right: -9, backgroundColor: C.walnut2, borderWidth: 1, borderColor: 'rgba(216,180,106,0.35)' },
  menuBtnMuted: { backgroundColor: 'rgba(255,123,107,0.2)' },
  menuText: { color: C.cream, fontSize: 13, fontWeight: '900', lineHeight: 16 },

  watchers: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 14 },
  watchersLabel: { color: C.creamDim, fontSize: 12, fontWeight: '700' },
  watcher: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.25)',
    maxWidth: '100%',
  },
  watcherName: { color: C.cream, fontWeight: '600', fontSize: 13, flexShrink: 1 },

  legend: { ...ui.label, marginBottom: 6 },
  choice: {
    flex: 1,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.3)',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  choiceOn: { borderColor: C.brassHi, backgroundColor: C.felt2 },
  choiceTitle: { color: C.cream, fontSize: 17, fontFamily: F.serif },
  choiceSmall: { color: C.creamDim, fontSize: 12, marginTop: 3 },
  waiting: { color: C.creamDim, fontStyle: 'italic', textAlign: 'center', marginTop: 18 },
});
