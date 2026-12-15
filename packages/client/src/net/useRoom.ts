import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { REMOVED_ERROR, type Ack, type Action, type BotLevel, type ClientToServer, type Mode, type Reaction, type RoomSummary, type RoomView, type ServerToClient } from '@domino/engine';

type Client = Socket<ServerToClient, ClientToServer>;

const ID_KEY = 'domino.playerId';

/** A random id this browser keeps, so a refresh puts you back in your seat. */
function playerId(): string {
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

let socket: Client | null = null;
export function getSocket(): Client {
  if (!socket) {
    // Same origin by default (the Vite dev proxy, or the server hosting the built page).
    const url = import.meta.env.VITE_SERVER_URL || undefined;
    socket = io(url, { auth: { playerId: playerId() }, transports: ['websocket', 'polling'] });
  }
  return socket;
}

export type RoomStatus = 'connecting' | 'online' | 'offline';

export function useRoom() {
  const [view, setView] = useState<RoomView | null>(null);
  const [status, setStatus] = useState<RoomStatus>('connecting');
  /** Set when we get bounced out of a room (e.g. the server restarted). */
  const [notice, setNotice] = useState<string | null>(null);
  const [reaction, setReaction] = useState<Reaction | null>(null);
  const [slam, setSlam] = useState<{ seat: number; id: number; power: number } | null>(null);
  const viewRef = useRef<RoomView | null>(null);
  viewRef.current = view;

  useEffect(() => {
    const s = getSocket();
    const onState = (v: RoomView) => setView(v);
    const onGone = (p: { reason: string }) => {
      setView(null);
      if (p?.reason === 'kicked') setNotice('The host removed you from the room. You can join again with the code.');
    };
    const onConnect = () => {
      setStatus('online');
      // Back online while in a room: make sure the server still has us.
      const v = viewRef.current;
      if (!v) return;
      const name = v.seats.find((x) => x.isYou)?.name ?? v.watchers.find((w) => w.isYou)?.name ?? '';
      s.timeout(8000)
        .emitWithAck('room:join', { code: v.code, name, rejoin: true })
        .then((r) => {
          if (!r.ok) {
            setView(null);
            setNotice(
              r.error === REMOVED_ERROR
                ? 'The host removed you from the room. You can join again with the code.'
                : `${r.error}. The game ended (the server may have restarted).`,
            );
          }
        })
        .catch(() => {});
    };
    const onDisconnect = () => setStatus('offline');
    s.on('room:state', onState);
    s.on('room:reaction', setReaction);
    s.on('room:slam', setSlam);
    s.on('room:gone', onGone);
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.io.on('reconnect_attempt', () => setStatus('connecting'));
    if (s.connected) setStatus('online');
    return () => {
      s.off('room:state', onState);
      s.off('room:reaction', setReaction);
      s.off('room:slam', setSlam);
      s.off('room:gone', onGone);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
    };
  }, []);

  const call = useCallback(async <T extends object>(fn: (s: Client) => Promise<Ack<T>>): Promise<Ack<T>> => {
    const s = getSocket();
    try {
      return await fn(s.timeout(8000));
    } catch {
      return { ok: false, error: 'Could not reach the game server. Check your connection.' };
    }
  }, []);

  return {
    view,
    status,
    notice,
    clearNotice: () => setNotice(null),
    create: (name: string, mode: Mode, timer: number, isPublic: boolean) =>
      call((s) => s.emitWithAck('room:create', { name, mode, timer, public: isPublic })),
    join: (code: string, name: string) => call((s) => s.emitWithAck('room:join', { code, name })),
    leave: () => {
      getSocket().emit('room:leave');
      setView(null);
    },
    seat: (seat: number) => call((s) => s.emitWithAck('room:seat', { seat })),
    watch: () => call((s) => s.emitWithAck('room:watch')),
    kick: (slot: number) => call((s) => s.emitWithAck('room:kick', { slot })),
    peekAsk: (seat: number) => call((s) => s.emitWithAck('peek:ask', { seat })),
    peekAnswer: (slot: number, allow: boolean) => call((s) => s.emitWithAck('peek:answer', { slot, allow })),
    peekStop: (slot?: number) => call((s) => s.emitWithAck('peek:stop', slot === undefined ? {} : { slot })),
    mute: (slot: number, muted: boolean) => call((s) => s.emitWithAck('room:mute', { slot, muted })),
    replay: (step: number | null) => call((s) => s.emitWithAck('room:replay', { step })),
    visibility: (isPublic: boolean) => call((s) => s.emitWithAck('room:visibility', { public: isPublic })),
    settings: (mode: Mode, timer: number, bots: BotLevel) => call((s) => s.emitWithAck('room:settings', { mode, timer, bots })),
    start: () => call((s) => s.emitWithAck('room:start')),
    lobby: () => call((s) => s.emitWithAck('room:lobby')),
    again: () => call((s) => s.emitWithAck('game:again')),
    act: (action: Action, slam?: number) => call((s) => s.emitWithAck('game:action', slam ? { action, slam } : { action })),
    /** The newest tile someone else slammed down. */
    slam,
    ready: () => getSocket().emit('game:ready'),
    reaction,
    react: (text: string) => getSocket().emit('game:react', { text }),
  };
}

export type RoomApi = ReturnType<typeof useRoom>;

/** The rooms people are in right now, kept up to date while the home page is showing. Null until it arrives. */
export function useRoomList(): RoomSummary[] | null {
  const [list, setList] = useState<RoomSummary[] | null>(null);
  useEffect(() => {
    const s = getSocket();
    const ask = () => s.emit('rooms:watch', true);
    s.on('rooms:list', setList);
    s.on('connect', ask); // a new connection starts with no list subscription
    if (s.connected) ask();
    return () => {
      s.off('rooms:list', setList);
      s.off('connect', ask);
      s.emit('rooms:watch', false);
    };
  }, []);
  return list;
}
