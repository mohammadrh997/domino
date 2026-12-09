import { MAX_WATCHERS, WATCHER_SLOT_BASE, type RoomView } from '@domino/engine';
import type { VoiceUi } from '../game/controller';
import { mySlot, voiceMembers, type VoiceApi } from '../net/useVoice';

/** The voice controls as the screens show them. */
export function voiceUi(api: VoiceApi, view: RoomView): VoiceUi {
  const me = mySlot(view);
  const seats: VoiceUi['seats'] = Array.from({ length: WATCHER_SLOT_BASE + MAX_WATCHERS }, () => null);
  for (const m of voiceMembers(view)) {
    if (!m.voice || m.isYou) continue;
    seats[m.slot] = {
      muted: m.voice.muted,
      speaking: api.speaking.has(m.slot),
      silenced: api.silenced.has(m.slot),
      // Out of voice yourself, there's nothing to connect: don't show anyone as connecting.
      linked: !api.joined || api.linked.has(m.slot),
    };
  }
  return {
    supported: api.supported,
    joined: api.joined,
    joining: api.joining,
    muted: api.muted,
    hostMuted: api.hostMuted,
    speaking: me !== null && api.speaking.has(me),
    seats,
    join: () => void api.join(),
    leave: api.leave,
    toggleMute: api.toggleMute,
    toggleSilence: api.toggleSilence,
  };
}
