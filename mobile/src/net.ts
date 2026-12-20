import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  REMOVED_ERROR,
  type Ack,
  type Action,
  type BotLevel,
  type ClientToServer,
  type Mode,
  type Reaction,
  type RoomSummary,
  type RoomView,
  type ServerToClient,
} from '@domino/engine';

/**
 * The connection to the game server: the same messages the website sends, so people on the app
 * and on the website sit at the same tables.
 */
type Client = Socket<ServerToClient, ClientToServer>;

let socket: Client | null = null;

/** Connect to a server (closing any earlier connection). Done once at start, and when the server is changed. */
export function connect(server: string, playerId: string): void {
  socket?.disconnect();
  socket = io(server, { auth: { playerId }, transports: ['websocket'], reconnectionDelayMax: 4000 });
}

export function getSocket(): Client {
  if (!socket) throw new Error('Not connected yet');
  return socket;
}

export type RoomStatus = 'connecting' | 'online' | 'offline';

export function useRoom() {
  const [view, setView] = useState<RoomView | null>(null);
  const [status, setStatus] = useState<RoomStatus>(() => (socket?.connected ? 'online' : 'connecting'));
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
    const onAttempt = () => setStatus('connecting');
    s.on('room:state', onState);
    s.on('room:reaction', setReaction);
    s.on('room:slam', setSlam);
    s.on('room:gone', onGone);
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.io.on('reconnect_attempt', onAttempt);
    if (s.connected) setStatus('online');
    return () => {
      s.off('room:state', onState);
      s.off('room:reaction', setReaction);
      s.off('room:slam', setSlam);
      s.off('room:gone', onGone);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.io.off('reconnect_attempt', onAttempt);
    };
  }, []);

  const call = useCallback(async <T extends object>(fn: (s: Client) => Promise<Ack<T>>): Promise<Ack<T>> => {
    try {
      return await fn(getSocket().timeout(8000) as unknown as Client);
    } catch {
      return { ok: false, error: 'Could not reach the game server. Check your connection.' };
    }
  }, []);

  return {
    view,
    status,
    notice,
    clearNotice: () => setNotice(null),
    create: (name: string, mode: Mode, timer: number) =>
      call((s) => s.emitWithAck('room:create', { name, mode, timer, public: true })),
    join: (code: string, name: string) => call((s) => s.emitWithAck('room:join', { code, name })),
    leave: () => {
      getSocket().emit('room:leave');
      setView(null);
    },
    seat: (seat: number) => call((s) => s.emitWithAck('room:seat', { seat })),
    watch: () => call((s) => s.emitWithAck('room:watch')),
    kick: (slot: number) => call((s) => s.emitWithAck('room:kick', { slot })),
    /** Host only: switch someone's mic off for everyone (they may be talking on the website). */
    mute: (slot: number, muted: boolean) => call((s) => s.emitWithAck('room:mute', { slot, muted })),
    peekAsk: (seat: number) => call((s) => s.emitWithAck('peek:ask', { seat })),
    peekAnswer: (slot: number, allow: boolean) => call((s) => s.emitWithAck('peek:answer', { slot, allow })),
    peekStop: (slot?: number) => call((s) => s.emitWithAck('peek:stop', slot === undefined ? {} : { slot })),
    replay: (step: number | null) => call((s) => s.emitWithAck('room:replay', { step })),
    visibility: (isPublic: boolean) => call((s) => s.emitWithAck('room:visibility', { public: isPublic })),
    settings: (mode: Mode, timer: number, bots: BotLevel) => call((s) => s.emitWithAck('room:settings', { mode, timer, bots })),
    start: () => call((s) => s.emitWithAck('room:start')),
    lobby: () => call((s) => s.emitWithAck('room:lobby')),
    again: () => call((s) => s.emitWithAck('game:again')),
    act: (action: Action, slam?: number) =>
      call((s) => s.emitWithAck('game:action', slam ? { action, slam } : { action })),
    slam,
    ready: () => {
      getSocket().emit('game:ready');
    },
    reaction,
    react: (text: string) => {
      getSocket().emit('game:react', { text });
    },
  };
}

export type RoomApi = ReturnType<typeof useRoom>;

/** The rooms people are in right now, kept up to date while the home screen shows. Null until it arrives. */
export function useRoomList(): RoomSummary[] | null {
  const [list, setList] = useState<RoomSummary[] | null>(null);
  useEffect(() => {
    const s = getSocket();
    const ask = () => s.emit('rooms:watch', true);
    s.on('rooms:list', setList);
    s.on('connect', ask);
    if (s.connected) ask();
    return () => {
      s.off('rooms:list', setList);
      s.off('connect', ask);
      s.emit('rooms:watch', false);
    };
  }, []);
  return list;
}
