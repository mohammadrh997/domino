import type { RoomView } from '@domino/engine';
import type { VoiceUi } from '../game/controller';
import type { VoiceApi } from '../net/useVoice';

/** The voice controls as the screens show them. */
export function voiceUi(api: VoiceApi, view: RoomView): VoiceUi {
  return {
    supported: api.supported,
    joined: api.joined,
    joining: api.joining,
    muted: api.muted,
    speaking: view.you !== null && api.speaking.has(view.you),
    seats: view.seats.map((s) =>
      s.voice && !s.isYou
        ? {
            muted: s.voice.muted,
            speaking: api.speaking.has(s.seat),
            silenced: api.silenced.has(s.seat),
            linked: api.linked.has(s.seat),
          }
        : null,
    ),
    join: () => void api.join(),
    leave: api.leave,
    toggleMute: api.toggleMute,
    toggleSilence: api.toggleSilence,
  };
}
