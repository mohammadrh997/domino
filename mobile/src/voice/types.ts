import type { IceServer } from '@domino/engine';

/**
 * The bits of WebRTC that voice chat uses. On the phone they come from react-native-webrtc, in the
 * browser copy of the app from the browser itself: the same calls either way, like on the website.
 */
export interface VTrack {
  readonly kind: string;
  enabled: boolean;
  readonly readyState: string;
  stop(): void;
  onended: (() => void) | null;
}

export interface VStream {
  getTracks(): VTrack[];
  getAudioTracks(): VTrack[];
}

export interface VCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface VDescription {
  type: string;
  sdp?: string;
}

export interface VSender {
  readonly track: VTrack | null;
  replaceTrack(track: VTrack | null): Promise<void>;
}

/** A stats report: a map of entries, each with a type (and, for sound, a level). */
export interface VStats {
  forEach(fn: (entry: { type: string; kind?: string; audioLevel?: number }) => void): void;
}

export interface VConnection {
  readonly connectionState: string;
  readonly signalingState: string;
  readonly remoteDescription: unknown;
  addTrack(track: VTrack, stream: VStream): unknown;
  createOffer(options?: object): Promise<VDescription>;
  createAnswer(): Promise<VDescription>;
  setLocalDescription(d: VDescription): Promise<void>;
  setRemoteDescription(d: { type: 'offer' | 'answer'; sdp: string }): Promise<void>;
  addIceCandidate(c: VCandidate): Promise<void>;
  getSenders(): VSender[];
  getStats(): Promise<VStats>;
  close(): void;
  onicecandidate: ((e: { candidate: VCandidate | null }) => void) | null;
  ontrack: ((e: { track: VTrack; streams: readonly VStream[] }) => void) | null;
  onconnectionstatechange: (() => void) | null;
}

/** Someone's voice, playing. */
export interface VPlayback {
  setMuted(muted: boolean): void;
  stop(): void;
}

export interface VoiceEngine {
  /** Voice chat works here (not in Expo Go, which hasn't got the voice parts). */
  supported: boolean;
  /** Your mic. Asks for permission the first time. */
  getMic(): Promise<VStream>;
  connect(iceServers: IceServer[]): VConnection;
  play(stream: VStream, track: VTrack): VPlayback;
  /** In a call: sound to the loudspeaker or headphones (on), back to normal (off). */
  callAudio(on: boolean): void;
}
