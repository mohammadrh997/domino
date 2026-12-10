import { useCallback, useEffect, useRef, useState } from 'react';
import type { IceServer, RoomView, VoiceSignal } from '@domino/engine';
import { setKeepAwake } from '../sound';
import { getSocket, type RoomStatus } from './useRoom';

/**
 * Voice chat for the room. Every player in voice connects straight to every other one
 * (at most three connections each); the game server only passes the setup messages along.
 * When two phones can't reach each other (some mobile networks, strict Wi-Fi), the sound goes
 * through a relay the server hands out, if it has one.
 */

const STUN: IceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
/** A connection still not through after this long is stuck: start it over. */
const CONNECT_TIMEOUT_MS = 20_000;
/** Ask the server for fresh relay logins after this long (they last a day). */
const RELAY_REFRESH_MS = 6 * 3600_000;

/** The relay servers, from the game server. Fine without them: voice just can't get past strict networks. */
async function fetchRelay(): Promise<IceServer[]> {
  try {
    const r = await getSocket().timeout(5000).emitWithAck('voice:relay');
    return r.ok ? r.iceServers : [];
  } catch {
    return [];
  }
}

/** Loud enough to count as talking (RMS of the waveform, 0–1). */
const SPEAK_LEVEL = 0.035;
/** Keep the "talking" glow on through short pauses between words. */
const SPEAK_HOLD_MS = 350;
const METER_EVERY_MS = 100;
/** How often to check the phone hasn't quietly cut the sound off (no event always says so). */
const SOUND_CHECK_MS = 3000;
const MIC: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
};

export type VoiceProblem = 'denied' | 'no-mic' | null;

interface Meter {
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  data: Float32Array<ArrayBuffer>;
  lastLoud: number;
}

interface Peer {
  key: string;
  seat: number;
  session: number;
  pc: RTCPeerConnection;
  audio: HTMLAudioElement;
  /** Connection candidates that arrived before the other side's description. */
  pending: RTCIceCandidateInit[];
  meter: Meter | null;
  /** Gives up on a connection that never gets through. */
  stuck: ReturnType<typeof setTimeout> | null;
}

export interface VoiceApi {
  /** This browser can do voice chat. */
  supported: boolean;
  /** Your mic is on (you're in voice). */
  joined: boolean;
  joining: boolean;
  muted: boolean;
  /** The host muted you: you can't unmute until they let you. */
  hostMuted: boolean;
  problem: VoiceProblem;
  /** Seats talking right now (including yours). */
  speaking: ReadonlySet<number>;
  /** Seats you've muted for yourself. */
  silenced: ReadonlySet<number>;
  /** Seats whose voice is connected to you. */
  linked: ReadonlySet<number>;
  join: () => Promise<void>;
  leave: () => void;
  toggleMute: () => void;
  toggleSilence: (seat: number) => void;
}

/** One connection per pair of voice sessions: a new session on either side means a new connection. */
const peerKey = (seat: number, session: number, mine: number) => `${seat}:${session}:${mine}`;

function makeMeter(ac: AudioContext, stream: MediaStream): Meter {
  const source = ac.createMediaStreamSource(stream);
  const analyser = ac.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser); // measured only, not played through here
  return { source, analyser, data: new Float32Array(analyser.fftSize), lastLoud: 0 };
}

function isLoud(m: Meter, now: number): boolean {
  m.analyser.getFloatTimeDomainData(m.data);
  let sum = 0;
  for (const v of m.data) sum += v * v;
  if (Math.sqrt(sum / m.data.length) > SPEAK_LEVEL) m.lastLoud = now;
  return now - m.lastLoud < SPEAK_HOLD_MS;
}

/** Everyone who can be in voice: players by seat, watchers by their slot. */
export function voiceMembers(
  view: RoomView,
): { slot: number; isYou: boolean; voice: RoomView['seats'][number]['voice']; hostMuted: boolean }[] {
  return [
    ...view.seats.map((s) => ({ slot: s.seat, isYou: s.isYou, voice: s.voice, hostMuted: s.hostMuted })),
    ...view.watchers.map((w) => ({ slot: w.slot, isYou: w.isYou, voice: w.voice, hostMuted: w.hostMuted })),
  ];
}

/** Your seat, or your watcher slot. */
export function mySlot(view: RoomView | null): number | null {
  if (!view) return null;
  return view.you ?? view.watchers.find((w) => w.isYou)?.slot ?? null;
}

const sameSet = (a: ReadonlySet<number>, b: ReadonlySet<number>) => a.size === b.size && [...a].every((x) => b.has(x));

export function useVoice(view: RoomView | null, status: RoomStatus): VoiceApi {
  const supported =
    typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof RTCPeerConnection !== 'undefined';

  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [muted, setMuted] = useState(false);
  const [problem, setProblem] = useState<VoiceProblem>(null);
  const [speaking, setSpeaking] = useState<ReadonlySet<number>>(new Set());
  const [silenced, setSilenced] = useState<ReadonlySet<number>>(new Set());
  const [linked, setLinked] = useState<ReadonlySet<number>>(new Set());
  const [retry, setRetry] = useState(0);

  const local = useRef<MediaStream | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const localMeter = useRef<Meter | null>(null);
  const peers = useRef(new Map<string, Peer>());
  const failures = useRef(new Map<string, number>());
  const relay = useRef<{ servers: IceServer[]; at: number }>({ servers: [], at: -Infinity });
  const loadRelay = useCallback(async () => {
    const servers = await fetchRelay();
    if (servers.length > 0 || relay.current.servers.length === 0) relay.current = { servers, at: Date.now() };
  }, []);
  const mutedRef = useRef(false);
  const silencedRef = useRef<ReadonlySet<number>>(silenced);
  silencedRef.current = silenced;
  const viewRef = useRef(view);
  viewRef.current = view;

  const members = view ? voiceMembers(view) : [];
  const me = mySlot(view);
  const mySession = members.find((m) => m.isYou)?.voice?.session ?? null;
  /** Who's in voice, and in which session: the connections follow this. */
  const hostMuted = !!members.find((m) => m.isYou)?.hostMuted;
  const hostMutedRef = useRef(hostMuted);
  hostMutedRef.current = hostMuted;
  /** Slots the host muted: we don't play them, even if their page keeps sending. */
  const gaggedKey = members.filter((m) => m.hostMuted && !m.isYou).map((m) => m.slot).join(',');
  const gagged = useRef<ReadonlySet<number>>(new Set());
  const heard = (seat: number) => !silencedRef.current.has(seat) && !gagged.current.has(seat);
  const voiceKey = members.map((m) => (m.voice ? `${m.slot}:${m.voice.session}` : '-')).join(',');

  const setLink = useCallback((seat: number, on: boolean) => {
    setLinked((prev) => {
      if (prev.has(seat) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(seat);
      else next.delete(seat);
      return next;
    });
  }, []);

  const send = (p: Peer, data: VoiceSignal) => getSocket().emit('voice:signal', { to: p.seat, session: p.session, data });

  const closePeer = useCallback(
    (p: Peer) => {
      peers.current.delete(p.key);
      if (p.stuck) clearTimeout(p.stuck);
      p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = null;
      p.pc.close();
      p.audio.onpause = null;
      p.audio.srcObject = null;
      p.meter?.source.disconnect();
      if (![...peers.current.values()].some((o) => o.seat === p.seat)) setLink(p.seat, false);
    },
    [setLink],
  );

  const openPeer = useCallback(
    (seat: number, session: number, mine: number): Peer => {
      const key = peerKey(seat, session, mine);
      if (Date.now() - relay.current.at > RELAY_REFRESH_MS) void loadRelay(); // for the next one
      const pc = new RTCPeerConnection({ iceServers: [...STUN, ...relay.current.servers] });
      const stream = local.current!;
      for (const t of stream.getTracks()) pc.addTrack(t, stream);
      const audio = new Audio();
      audio.autoplay = true;
      audio.muted = !heard(seat);
      // The phone paused it (an interruption): play on, while the call is still ours.
      audio.onpause = () => {
        if (peers.current.get(key) === peer && audio.srcObject && document.visibilityState === 'visible') void audio.play().catch(() => {});
      };
      const peer: Peer = { key, seat, session, pc, audio, pending: [], meter: null, stuck: null };

      // Start over, after a pause that grows with each failure so a pair that can't connect doesn't spin.
      const fail = () => {
        const n = (failures.current.get(key) ?? 0) + 1;
        failures.current.set(key, n);
        closePeer(peer);
        void loadRelay(); // fresh relay logins for the next try
        setTimeout(() => setRetry((r) => r + 1), Math.min(30_000, 1000 * 2 ** (n - 1)));
      };
      peer.stuck = setTimeout(() => {
        if (peers.current.get(key) === peer && pc.connectionState !== 'connected') fail();
      }, CONNECT_TIMEOUT_MS);

      pc.onicecandidate = (e) => {
        if (!e.candidate) return;
        const c = e.candidate.toJSON();
        send(peer, {
          kind: 'candidate',
          candidate: { candidate: c.candidate ?? '', sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null },
        });
      };
      pc.ontrack = (e) => {
        const remote = e.streams[0] ?? new MediaStream([e.track]);
        audio.srcObject = remote;
        void audio.play().catch(() => {});
        if (ctx.current && !peer.meter) peer.meter = makeMeter(ctx.current, remote);
      };
      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === 'connected') {
          failures.current.delete(key);
          if (peer.stuck) clearTimeout(peer.stuck);
          peer.stuck = null;
          setLink(seat, true);
        } else if (state === 'disconnected') {
          setLink(seat, false); // often comes back by itself
        } else if (state === 'failed') {
          fail();
        }
      };
      peers.current.set(key, peer);
      return peer;
    },
    [closePeer, setLink, loadRelay],
  );

  const flush = async (p: Peer) => {
    for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
  };

  // Messages from the other players' browsers.
  useEffect(() => {
    const s = getSocket();
    const onSignal = async ({ from, session, data }: { from: number; session: number; data: VoiceSignal }) => {
      const v = viewRef.current;
      const mine = v ? voiceMembers(v).find((m) => m.isYou)?.voice?.session : undefined;
      if (!local.current || mine == null) return;
      const key = peerKey(from, session, mine);
      let p = peers.current.get(key);
      try {
        if (data.kind === 'description' && data.type === 'offer') {
          // A second offer means they started over: so do we.
          if (p?.pc.remoteDescription) {
            closePeer(p);
            p = undefined;
          }
          p ??= openPeer(from, session, mine);
          await p.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
          await flush(p);
          const answer = await p.pc.createAnswer();
          await p.pc.setLocalDescription(answer);
          send(p, { kind: 'description', type: 'answer', sdp: answer.sdp ?? '' });
        } else if (data.kind === 'description' && p && p.pc.signalingState === 'have-local-offer') {
          await p.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
          await flush(p);
        } else if (data.kind === 'candidate' && p) {
          if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.candidate).catch(() => {});
          else p.pending.push(data.candidate);
        }
      } catch (e) {
        console.warn('Voice setup failed', e);
      }
    };
    s.on('voice:signal', onSignal);
    return () => void s.off('voice:signal', onSignal);
  }, [openPeer, closePeer]);

  // Keep one connection to each other player in voice. Of each pair, the lower seat calls.
  useEffect(() => {
    const v = viewRef.current;
    const want = new Map<string, { seat: number; session: number }>();
    if (joined && local.current && v && me !== null && mySession !== null) {
      for (const m of voiceMembers(v)) {
        if (m.slot !== me && m.voice) want.set(peerKey(m.slot, m.voice.session, mySession), { seat: m.slot, session: m.voice.session });
      }
    }
    for (const [key, p] of peers.current) if (!want.has(key)) closePeer(p);
    for (const [key, w] of want) {
      if (peers.current.has(key) || me === null || mySession === null) continue;
      const p = openPeer(w.seat, w.session, mySession);
      if (me < w.seat) {
        void (async () => {
          try {
            const offer = await p.pc.createOffer();
            await p.pc.setLocalDescription(offer);
            send(p, { kind: 'description', type: 'offer', sdp: offer.sdp ?? '' });
          } catch (e) {
            console.warn('Voice call failed', e);
          }
        })();
      }
    }
  }, [joined, me, mySession, voiceKey, retry, openPeer, closePeer]);

  // Back from a dropped connection: the server took us out of voice, so step back in.
  useEffect(() => {
    if (joined && status === 'online' && view && me !== null && !voiceMembers(view).find((m) => m.isYou)?.voice) {
      getSocket().emit('voice:set', { on: true, muted: mutedRef.current });
    }
  }, [joined, status, view, me]);

  // The host muted us: mic off, until we unmute ourselves after they allow it.
  useEffect(() => {
    if (!hostMuted) return;
    mutedRef.current = true;
    for (const t of local.current?.getAudioTracks() ?? []) t.enabled = false;
    setMuted(true);
  }, [hostMuted, joined]);

  // Don't play anyone the host muted.
  useEffect(() => {
    gagged.current = new Set(gaggedKey ? gaggedKey.split(',').map(Number) : []);
    for (const p of peers.current.values()) p.audio.muted = !heard(p.seat);
  }, [gaggedKey]);

  // Who's talking.
  useEffect(() => {
    if (!joined) return;
    const id = setInterval(() => {
      const now = performance.now();
      const next = new Set<number>();
      const v = viewRef.current;
      const slot = mySlot(v);
      if (localMeter.current && !mutedRef.current && slot !== null && isLoud(localMeter.current, now)) next.add(slot);
      for (const p of peers.current.values()) if (p.meter && isLoud(p.meter, now)) next.add(p.seat);
      setSpeaking((prev) => (sameSet(prev, next) ? prev : next));
    }, METER_EVERY_MS);
    return () => clearInterval(id);
  }, [joined]);

  /**
   * Phones take the mic away (a phone call, another app, the screen locking): the calls stay up but
   * send silence. Get the mic again and put it into every open call, without redoing the calls.
   */
  const recovering = useRef(false);
  const recoverMic = useCallback(async () => {
    const old = local.current;
    if (!old || recovering.current) return;
    if (old.getAudioTracks().some((t) => t.readyState === 'live')) return;
    recovering.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia(MIC);
      if (local.current !== old) {
        // Left voice meanwhile.
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      const track = stream.getAudioTracks()[0]!;
      track.enabled = !mutedRef.current;
      for (const p of peers.current.values()) {
        for (const s of p.pc.getSenders()) if (s.track === null || s.track.kind === 'audio') await s.replaceTrack(track).catch(() => {});
      }
      local.current = stream;
      localMeter.current?.source.disconnect();
      if (ctx.current) localMeter.current = makeMeter(ctx.current, stream);
      watchMic(stream);
    } catch (e) {
      // Not now (the phone call is still going, or the page is hidden): try again when it's back.
      console.warn('Voice: could not get the mic back yet', e);
    } finally {
      recovering.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const recoverRef = useRef(recoverMic);
  recoverRef.current = recoverMic;
  const watchMic = (stream: MediaStream) => {
    for (const t of stream.getAudioTracks()) t.onended = () => void recoverRef.current();
  };

  // The phone may pause the sound, put the audio to sleep or take the mic: when you come back to
  // the page (unlocked, switched back from another app), but also while you stay on it (on iPhone
  // a notification, Siri or a call ringing can do it). Wake it all up: right away when the phone
  // says so, every few seconds in case it doesn't, and on your next tap if it refused without one.
  useEffect(() => {
    if (!joined) return;
    const wake = () => {
      // Left voice (it puts the audio to sleep on purpose), or not on the page.
      if (!local.current || document.visibilityState !== 'visible') return;
      const ac = ctx.current;
      if (ac && ac.state !== 'running' && ac.state !== 'closed') void ac.resume().catch(() => {});
      for (const p of peers.current.values()) if (p.audio.srcObject && p.audio.paused) void p.audio.play().catch(() => {});
      void recoverMic();
    };
    const ac = ctx.current;
    if (ac) ac.onstatechange = wake;
    const check = setInterval(wake, SOUND_CHECK_MS);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('focus', wake);
    document.addEventListener('pointerdown', wake, { capture: true });
    document.addEventListener('touchend', wake, { capture: true });
    return () => {
      if (ac) ac.onstatechange = null;
      clearInterval(check);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('focus', wake);
      document.removeEventListener('pointerdown', wake, { capture: true });
      document.removeEventListener('touchend', wake, { capture: true });
    };
  }, [joined, recoverMic]);

  // The game sounds stay awake during the call (see setKeepAwake).
  useEffect(() => {
    setKeepAwake(joined);
    return () => setKeepAwake(false);
  }, [joined]);

  const join = useCallback(async () => {
    if (!supported || local.current) return;
    setJoining(true);
    setProblem(null);
    try {
      const [stream] = await Promise.all([navigator.mediaDevices.getUserMedia(MIC), loadRelay()]);
      local.current = stream;
      watchMic(stream);
      // Started from the tap, so phones let it play sound.
      const ac = ctx.current ?? new AudioContext();
      ctx.current = ac;
      void ac.resume();
      localMeter.current = makeMeter(ac, stream);
      const startMuted = hostMutedRef.current;
      for (const t of stream.getAudioTracks()) t.enabled = !startMuted;
      mutedRef.current = startMuted;
      setMuted(startMuted);
      setJoined(true);
      getSocket().emit('voice:set', { on: true, muted: startMuted });
    } catch (e) {
      const name = (e as DOMException | undefined)?.name;
      setProblem(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'no-mic');
    } finally {
      setJoining(false);
    }
  }, [supported, loadRelay]);

  const leave = useCallback(() => {
    for (const p of [...peers.current.values()]) closePeer(p);
    failures.current.clear();
    for (const t of local.current?.getTracks() ?? []) {
      t.onended = null;
      t.stop();
    }
    local.current = null;
    localMeter.current?.source.disconnect();
    localMeter.current = null;
    // Nothing left to measure: let the audio hardware sleep (joining again wakes it).
    if (ctx.current?.state === 'running') void ctx.current.suspend();
    setJoined(false);
    setSpeaking(new Set());
    if (viewRef.current) getSocket().emit('voice:set', { on: false, muted: false });
  }, [closePeer]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    if (!next && hostMutedRef.current) return; // the host has to let you talk first
    mutedRef.current = next;
    for (const t of local.current?.getAudioTracks() ?? []) t.enabled = !next;
    setMuted(next);
    getSocket().emit('voice:set', { on: true, muted: next });
  }, []);

  const toggleSilence = useCallback((seat: number) => {
    const next = new Set(silencedRef.current);
    if (next.has(seat)) next.delete(seat);
    else next.add(seat);
    silencedRef.current = next;
    for (const p of peers.current.values()) if (p.seat === seat) p.audio.muted = !heard(seat);
    setSilenced(next);
  }, []);

  // Leaving the room ends voice; so does closing the page.
  const inRoom = !!view;
  useEffect(() => {
    if (!inRoom && local.current) leave();
  }, [inRoom, leave]);
  useEffect(() => () => leave(), [leave]);

  return { supported, joined, joining, muted, hostMuted, problem, speaking, silenced, linked, join, leave, toggleMute, toggleSilence };
}
