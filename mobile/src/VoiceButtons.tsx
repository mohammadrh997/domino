import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { RoomView } from '@domino/engine';
import { HangUpIcon, MicIcon, SilencedIcon } from './icons';
import { useLite } from './lite';
import { C, F } from './theme';
import { voiceMembers, type VoiceApi } from './voice/useVoice';

/**
 * Your voice chat buttons, as on the website: join, then mute / unmute, and hang up.
 * `labelled` adds words, for the room screen where there's space.
 */
export function VoiceButtons({
  v,
  slot,
  labelled,
  small,
  style,
}: {
  v: VoiceApi;
  /** Your seat (or watcher slot): your mic glows while you talk. */
  slot: number | null;
  labelled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const lite = useLite();
  if (!v.supported) return null;
  const size = small ? styles.small : null;
  const shadow = !lite && styles.shadow;
  if (!v.joined) {
    return (
      <View style={[styles.row, style]}>
        <Pressable
          onPress={() => void v.join()}
          disabled={v.joining}
          style={({ pressed }) => [styles.btn, size, shadow, labelled && styles.wide, (pressed || v.joining) && styles.pressed]}
          accessibilityLabel="Join voice chat"
        >
          <MicIcon color={C.creamDim} size={small ? 16 : 19} />
          {labelled && <Text style={styles.label}>{v.joining ? 'Starting mic…' : 'Join voice chat'}</Text>}
        </Pressable>
      </View>
    );
  }
  const tone = v.muted ? C.danger : C.ok;
  const talking = slot !== null && v.speaking.has(slot) && !v.muted;
  return (
    <View style={[styles.row, style]}>
      <Pressable
        onPress={v.leave}
        style={({ pressed }) => [styles.btn, styles.leave, small && styles.leaveSmall, shadow, pressed && styles.pressed]}
        accessibilityLabel="Leave voice chat"
      >
        <HangUpIcon color="#fff" size={small ? 14 : 16} />
      </Pressable>
      <Pressable
        onPress={v.toggleMute}
        disabled={v.hostMuted}
        style={({ pressed }) => [
          styles.btn,
          size,
          shadow,
          labelled && styles.wide,
          { borderColor: v.muted ? 'rgba(255,123,107,0.7)' : 'rgba(143,220,156,0.7)' },
          talking && styles.talking,
          v.hostMuted && { opacity: 0.6 },
          pressed && styles.pressed,
        ]}
        accessibilityLabel={v.hostMuted ? 'The host muted you' : v.muted ? 'Unmute your mic' : 'Mute your mic'}
      >
        <MicIcon off={v.muted} color={tone} size={small ? 16 : 19} />
        {labelled && <Text style={[styles.label, { color: tone }]}>{v.hostMuted ? 'Muted by host' : v.muted ? 'Muted' : 'Mic on'}</Text>}
      </Pressable>
    </View>
  );
}

/** What a player's name plate shows of their voice: null when they're not in voice. */
export interface SeatVoice {
  muted: boolean;
  speaking: boolean;
  silenced: boolean;
  /** Connected to you (or you're not in voice yourself: nothing to connect). */
  linked: boolean;
}

/** The little mic on someone's name plate. Tap it to mute them for yourself. */
export function SeatMic({ voice, onToggle, small }: { voice: SeatVoice; onToggle: () => void; small?: boolean }) {
  const color = voice.silenced || voice.muted ? C.danger : voice.speaking ? C.ok : C.creamDim;
  return (
    <Pressable
      onPress={onToggle}
      hitSlop={10}
      style={[
        styles.seatMic,
        small && styles.seatMicSmall,
        voice.speaking && !voice.silenced && styles.seatMicTalking,
        voice.silenced && styles.seatMicSilenced,
        !voice.linked && { opacity: 0.45 },
      ]}
      accessibilityLabel={voice.silenced ? 'Unmute them' : 'Mute them for you'}
    >
      {voice.silenced ? <SilencedIcon color={color} size={small ? 10 : 12} /> : <MicIcon off={voice.muted} color={color} size={small ? 10 : 12} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  btn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.walnut3,
    borderWidth: 1,
    borderColor: C.brass,
  },
  small: { width: 34, height: 34, borderRadius: 17 },
  shadow: { boxShadow: '0 4px 12px rgba(0,0,0,0.5)' },
  wide: { width: 'auto', flexDirection: 'row', gap: 8, paddingLeft: 14, paddingRight: 16 },
  label: { color: C.creamDim, fontFamily: F.serif, fontSize: 15 },
  pressed: { transform: [{ scale: 1.08 }], borderColor: C.brassHi },
  talking: { boxShadow: '0 0 0 3px rgba(143,220,156,0.5), 0 4px 12px rgba(0,0,0,0.4)' },
  leave: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#a63a2f', borderColor: '#8f2b22' },
  leaveSmall: { width: 29, height: 29, borderRadius: 15 },
  seatMic: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  seatMicSmall: { width: 16, height: 16, borderRadius: 8 },
  seatMicTalking: { boxShadow: '0 0 0 2px rgba(143,220,156,0.6)' },
  seatMicSilenced: { backgroundColor: 'rgba(255,123,107,0.18)' },
});

/** What each other player's (or watcher's) plate shows of their voice, by slot (none: not in voice). */
export function seatVoices(v: VoiceApi | undefined, view: RoomView): Record<number, SeatVoice> {
  const out: Record<number, SeatVoice> = {};
  if (!v?.supported) return out;
  for (const m of voiceMembers(view)) {
    if (!m.voice || m.isYou) continue;
    out[m.slot] = {
      muted: m.voice.muted,
      speaking: v.speaking.has(m.slot),
      silenced: v.silenced.has(m.slot),
      // Out of voice yourself, there's nothing to connect: don't show anyone as connecting.
      linked: !v.joined || v.linked.has(m.slot),
    };
  }
  return out;
}
