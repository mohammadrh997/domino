import { NativeModules } from 'react-native';
import { callAudio } from '../../modules/call-audio';
import type { VConnection, VoiceEngine, VStream } from './types';

/**
 * On the phone: react-native-webrtc. It isn't in Expo Go, so there voice chat is simply off
 * (loading it there would crash the app).
 */
type WebRTC = typeof import('react-native-webrtc');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const rtc: WebRTC | null = NativeModules.WebRTCModule ? require('react-native-webrtc') : null;

export const engine: VoiceEngine = {
  supported: rtc !== null,
  getMic: async () =>
    // Echo cancelling and noise removal are on by default here.
    (await rtc!.mediaDevices.getUserMedia({ audio: true, video: false })) as unknown as VStream,
  connect: (iceServers) => new rtc!.RTCPeerConnection({ iceServers }) as unknown as VConnection,
  // Their voice plays by itself as soon as it arrives; muting it turns their track off on this phone.
  play: (_stream, track) => ({
    setMuted: (m) => void (track.enabled = !m),
    stop: () => {},
  }),
  callAudio: (on) => (on ? callAudio.start() : callAudio.stop()),
};
