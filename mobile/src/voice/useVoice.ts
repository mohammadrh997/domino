import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { IceServer, RoomView, VoiceSignal } from '@domino/engine';
import { getSocket, type RoomStatus } from '../net';
import { engine } from './engine';
import type { VCandidate, VConnection, VPlayback, VStream } from './types';

/**
 * Voice chat for the room: the website's (packages/client/src/net/useVoice.ts), on the phone.
 * Every player in voice connects straight to every other one, website or app alike; the game
 * server only passes the setup messages along. When two phones can't reach each other (some
 * mobile networks, strict Wi-Fi), the sound goes through a relay the server hands out, if it has one.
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

/** Loud enough to count as talking (the connection's own sound level, 0–1). */
const SPEAK_LEVEL = 0.04;
/** Keep the "talking" glow on through short pauses between words. */
const SPEAK_HOLD_MS = 400;
const METER_EVERY_MS = 200;
/** How often to check the phone hasn't quietly taken the mic away (a phone call, another app). */
const MIC_CHECK_MS = 3000;

export type VoiceProblem = 'denied' | 'no-mic' | null;

interface Peer {
  key: string;
  seat: number;
  session: number;
  pc: VConnection;
  /** Their voice, once it arrives. */
  sound: VPlayback | null;
  /** Connection candidates that arrived before the other side's description. */
  pending: VCandidate[];
  /** When they (and you, on this connection) were last loud. */
  lastLoud: number;
  lastLoudMe: number;
  /** Gives up on a connection that never gets through. */
  stuck: ReturnType<typeof setTimeout> | null;
}

export interface VoiceApi {
  /** This app can do voice chat (not in Expo Go). */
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
  const supported = engine.supported;

  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [muted, setMuted] = useState(false);
  const [problem, setProblem] = useState<VoiceProblem>(null);
  const [speaking, setSpeaking] = useState<ReadonlySet<number>>(new Set());
  const [silenced, setSilenced] = useState<ReadonlySet<number>>(new Set());
  const [linked, setLinked] = useState<ReadonlySet<number>>(new Set());
  const [retry, setRetry] = useState(0);

  const local = useRef<VStream | null>(null);
  const peers = useRef(new Map<string, Peer>());
  const failures = useRef(new Map<string, number>());
  const relay = useRef<{ servers: IceServer[]; at: number }>({ servers: [], at: -Infinity });
  const loadRelay = useCallback(async () => {
    const servers = await fetchRelay();
    if (servers.length > 0 || relay.current.servers.length === 0) relay.current = { servers, at: Date.now() };
  }, []);
  const mutedRef = useRef(false);
  const silencedRef = useRef<ReadonlySet<number>>(silenced);
  const viewRef = useRef(view);
  useEffect(() => {
    silencedRef.current = silenced;
    viewRef.current = view;
  });

  const members = view ? voiceMembers(view) : [];
  const me = mySlot(view);
  const mySession = members.find((m) => m.isYou)?.voice?.session ?? null;
  const hostMuted = !!members.find((m) => m.isYou)?.hostMuted;
  const hostMutedRef = useRef(hostMuted);
  useEffect(() => {
    hostMutedRef.current = hostMuted;
  });
  /** Slots the host muted: we don't play them, even if their app keeps sending. */
  const gaggedKey = members
    .filter((m) => m.hostMuted && !m.isYou)
    .map((m) => m.slot)
    .join(',');
  const gagged = useRef<ReadonlySet<number>>(new Set());
  const heard = (seat: number) => !silencedRef.current.has(seat) && !gagged.current.has(seat);
  /** Who's in voice, and in which session: the connections follow this. */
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
      p.sound?.stop();
      p.pc.close();
      if (![...peers.current.values()].some((o) => o.seat === p.seat)) setLink(p.seat, false);
    },
    [setLink],
  );

  const openPeer = useCallback(
    (seat: number, session: number, mine: number): Peer => {
      const key = peerKey(seat, session, mine);
      if (Date.now() - relay.current.at > RELAY_REFRESH_MS) void loadRelay(); // for the next one
      const pc = engine.connect([...STUN, ...relay.current.servers]);
      const stream = local.current!;
      for (const t of stream.getTracks()) pc.addTrack(t, stream);
      const peer: Peer = { key, seat, session, pc, sound: null, pending: [], lastLoud: 0, lastLoudMe: 0, stuck: null };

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
        const c = e.candidate;
        send(peer, {
          kind: 'candidate',
          candidate: { candidate: c.candidate ?? '', sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null },
        });
      };
      pc.ontrack = (e) => {
        if (e.track.kind !== 'audio' || peer.sound) return;
        const remote = e.streams[0];
        if (!remote) return;
        peer.sound = engine.play(remote, e.track);
        peer.sound.setMuted(!heard(seat));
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

  // Messages from the other players' apps and browsers (on the connection there is: a new one
  // comes with a change of server, and the status changes with it).
  useEffect(() => {
    let s: ReturnType<typeof getSocket>;
    try {
      s = getSocket();
    } catch {
      return; // not connected yet
    }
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
  }, [openPeer, closePeer, status]);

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
            const offer = await p.pc.createOffer({});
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
    setMuted(true); // eslint-disable-line react-hooks/set-state-in-effect
  }, [hostMuted, joined]);

  // Don't play anyone the host muted.
  useEffect(() => {
    gagged.current = new Set(gaggedKey ? gaggedKey.split(',').map(Number) : []);
    for (const p of peers.current.values()) p.sound?.setMuted(!heard(p.seat));
  }, [gaggedKey]);

  // Who's talking: each connection reports how loud the sound coming in (and going out) is.
  useEffect(() => {
    if (!joined) return;
    let busy = false;
    const id = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const now = Date.now();
        const list = [...peers.current.values()];
        await Promise.all(
          list.map(async (p) => {
            const report = await p.pc.getStats().catch(() => null);
            report?.forEach((s) => {
              if (s.kind !== 'audio' || typeof s.audioLevel !== 'number' || s.audioLevel < SPEAK_LEVEL) return;
              if (s.type === 'inbound-rtp') p.lastLoud = now;
              else if (s.type === 'media-source') p.lastLoudMe = now;
            });
          }),
        );
        const next = new Set<number>();
        const slot = mySlot(viewRef.current);
        for (const p of list) if (now - p.lastLoud < SPEAK_HOLD_MS) next.add(p.seat);
        if (slot !== null && !mutedRef.current && list.some((p) => now - p.lastLoudMe < SPEAK_HOLD_MS)) next.add(slot);
        setSpeaking((prev) => (sameSet(prev, next) ? prev : next));
      } finally {
        busy = false;
      }
    }, METER_EVERY_MS);
    return () => clearInterval(id);
  }, [joined]);

  /**
   * The phone takes the mic away (a phone call, another app, the app in the background): the calls
   * stay up but send silence. Get the mic again and put it into every open call, without redoing them.
   */
  const recovering = useRef(false);
  const recoverMic = useCallback(async () => {
    const old = local.current;
    if (!old || recovering.current) return;
    if (old.getAudioTracks().some((t) => t.readyState === 'live')) return;
    recovering.current = true;
    try {
      const stream = await engine.getMic();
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
    } catch (e) {
      // Not now (the phone call is still going): try again in a moment.
      console.warn('Voice: could not get the mic back yet', e);
    } finally {
      recovering.current = false;
    }
  }, []);

  // Check on the mic every few seconds, and as soon as you come back to the app.
  useEffect(() => {
    if (!joined) return;
    const check = setInterval(() => void recoverMic(), MIC_CHECK_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        void recoverMic();
        engine.callAudio(true); // another app may have changed where the sound goes
      }
    });
    return () => {
      clearInterval(check);
      sub.remove();
    };
  }, [joined, recoverMic]);

  const join = useCallback(async () => {
    if (!supported || local.current) return;
    setJoining(true);
    setProblem(null);
    try {
      const [stream] = await Promise.all([engine.getMic(), loadRelay()]);
      local.current = stream;
      engine.callAudio(true);
      const startMuted = hostMutedRef.current;
      for (const t of stream.getAudioTracks()) t.enabled = !startMuted;
      mutedRef.current = startMuted;
      setMuted(startMuted);
      setJoined(true);
      getSocket().emit('voice:set', { on: true, muted: startMuted });
    } catch (e) {
      const name = (e as { name?: string } | undefined)?.name;
      setProblem(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'no-mic');
    } finally {
      setJoining(false);
    }
  }, [supported, loadRelay]);

  const leave = useCallback(() => {
    for (const p of [...peers.current.values()]) closePeer(p);
    failures.current.clear();
    const had = local.current !== null;
    for (const t of local.current?.getTracks() ?? []) t.stop();
    local.current = null;
    if (had) engine.callAudio(false);
    setJoined(false);
    setSpeaking(new Set());
    if (viewRef.current) {
      try {
        getSocket().emit('voice:set', { on: false, muted: false });
      } catch {
        /* not connected: the server drops us from voice anyway */
      }
    }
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
    for (const p of peers.current.values()) if (p.seat === seat) p.sound?.setMuted(!heard(seat));
    setSilenced(next);
  }, []);

  // Leaving the room ends voice; so does closing the app.
  const inRoom = !!view;
  useEffect(() => {
    if (!inRoom && local.current) leave();
  }, [inRoom, leave]);
  useEffect(() => () => leave(), [leave]);

  return { supported, joined, joining, muted, hostMuted, problem, speaking, silenced, linked, join, leave, toggleMute, toggleSilence };
}
