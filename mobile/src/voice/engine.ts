import type { IceServer } from '@domino/engine';
import type { VConnection, VoiceEngine, VStream } from './types';

/** The browser copy of the app (for testing): the browser's own WebRTC, as on the website. */
const g = globalThis as unknown as {
  RTCPeerConnection?: new (config: { iceServers: IceServer[] }) => VConnection;
  navigator?: { mediaDevices?: { getUserMedia(c: object): Promise<VStream> } };
  Audio?: new () => { autoplay: boolean; muted: boolean; srcObject: unknown; play(): Promise<void> };
};

export const engine: VoiceEngine = {
  supported: !!g.RTCPeerConnection && !!g.navigator?.mediaDevices,
  getMic: () =>
    g.navigator!.mediaDevices!.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    }),
  connect: (iceServers) => new g.RTCPeerConnection!({ iceServers }),
  play(stream) {
    const audio = new g.Audio!();
    audio.autoplay = true;
    audio.srcObject = stream;
    void audio.play().catch(() => {});
    return {
      setMuted: (m) => void (audio.muted = m),
      stop: () => void (audio.srcObject = null),
    };
  },
  callAudio: () => {},
};
