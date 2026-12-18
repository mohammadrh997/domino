import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { Server, type Socket } from 'socket.io';
import {
  normalizeCode,
  REACTIONS,
  VOICE_SIGNAL_MAX,
  type Ack,
  type ClientToServer,
  type ServerToClient,
  type VoiceSignal,
} from '@domino/engine';
import { makeRelay, relayKeysFromEnv } from './relay';
import { DEFAULT_TIMING, Room, RoomError, type RoomTiming } from './room';

type IO = Server<ClientToServer, ServerToClient>;
type ClientSocket = Socket<ClientToServer, ServerToClient>;

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
const ROOM_IDLE_MS = 30 * 60_000;
/** Socket.IO room of the home pages that want the room list. */
const LIST_WATCHERS = 'room-list';
/** Changes in this window go out to the home pages as one list. */
const LIST_EVERY_MS = 400;
/** The longest list a home page gets. */
const LIST_MAX = 60;
/** Shortest gap between two reactions from one player. */
const REACT_GAP_MS = 800;

export interface ServerOptions {
  port?: number;
  /** Folder with the built client to serve, if any. */
  staticDir?: string;
  timing?: RoomTiming;
  corsOrigin?: string | string[];
  /** Voice relay logins. Default: Cloudflare, if its keys are set (see relay.ts). */
  relay?: ReturnType<typeof makeRelay>;
}

/**
 * The game server: private rooms over Socket.IO, plus (optionally) the built web client.
 * Players are identified by a random id their browser keeps, so a refresh or a dropped
 * connection gets them straight back into their seat.
 */
export function startServer(opts: ServerOptions = {}) {
  const rooms = new Map<string, Room>();
  /** Which room each player is in. */
  const roomOfPlayer = new Map<string, string>();
  /** The live socket for each player (the newest tab wins). */
  const socketOfPlayer = new Map<string, ClientSocket>();
  const relay = opts.relay ?? makeRelay(relayKeysFromEnv());

  const http = createServer((req, res) => {
    // Nothing a web request sends may take the game server down.
    try {
      serveStatic(opts.staticDir, req.url ?? '/', res);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  const io: IO = new Server(http, {
    cors: { origin: opts.corsOrigin ?? '*' },
    pingInterval: 10_000,
    pingTimeout: 8_000,
  });

  function broadcast(room: Room) {
    for (const m of room.members()) socketOfPlayer.get(m.playerId)?.emit('room:state', room.viewFor(m.playerId));
    listChanged();
  }

  /** A quick reaction (or a bot's line) to everyone in the room. */
  function sendReaction(room: Room, seat: number, text: string) {
    const msg = { seat, text, id: Date.now() * 10 + seat };
    for (const m of room.members()) socketOfPlayer.get(m.playerId)?.emit('room:reaction', msg);
  }

  /**
   * The rooms for the home page: ones somebody is in right now. Rooms you can still sit down in
   * come first, then the busiest.
   */
  function roomList() {
    return [...rooms.values()]
      .filter((r) => r.members().some((m) => m.connected))
      .map((r) => r.summary())
      .sort(
        (a, b) =>
          Number(a.phase === 'game') - Number(b.phase === 'game') ||
          Number(b.players < b.seats) - Number(a.players < a.seats) ||
          b.players - a.players ||
          b.id - a.id,
      )
      .slice(0, LIST_MAX);
  }

  let listTimer: ReturnType<typeof setTimeout> | null = null;
  function listChanged() {
    if (listTimer) return;
    listTimer = setTimeout(() => {
      listTimer = null;
      io.to(LIST_WATCHERS).emit('rooms:list', roomList());
    }, LIST_EVERY_MS);
  }

  function newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
      if (!rooms.has(code)) return code;
    }
  }

  function leaveCurrentRoom(playerId: string) {
    const code = roomOfPlayer.get(playerId);
    if (!code) return;
    roomOfPlayer.delete(playerId);
    const room = rooms.get(code);
    if (!room) return;
    room.leave(playerId);
    if (room.members().length === 0) closeRoom(room);
  }

  function closeRoom(room: Room) {
    room.dispose();
    rooms.delete(room.code);
    for (const [pid, code] of roomOfPlayer) if (code === room.code) roomOfPlayer.delete(pid);
    listChanged();
  }

  /** Run a handler and answer with ok/error. */
  function handle<T extends object>(ack: ((r: Ack<T>) => void) | undefined, fn: () => T) {
    try {
      const result = fn();
      ack?.({ ok: true, ...result });
    } catch (e) {
      const error = e instanceof RoomError ? e.message : 'Something went wrong';
      if (!(e instanceof RoomError)) console.error(e);
      ack?.({ ok: false, error });
    }
  }

  io.on('connection', (socket: ClientSocket) => {
    const playerId = String(socket.handshake.auth?.playerId ?? '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(playerId)) {
      socket.disconnect(true);
      return;
    }
    socketOfPlayer.get(playerId)?.disconnect(true);
    socketOfPlayer.set(playerId, socket);

    let lastReactAt = 0;
    const room = () => {
      const code = roomOfPlayer.get(playerId);
      const r = code ? rooms.get(code) : undefined;
      if (!r) throw new RoomError('You are not in a room');
      return r;
    };

    // Back after a refresh or a dropped connection: straight back into your seat.
    const code = roomOfPlayer.get(playerId);
    const existing = code ? rooms.get(code) : undefined;
    if (existing && existing.slotOf(playerId) !== null) existing.setConnected(playerId, true);

    socket.on('room:create', (p, ack) =>
      handle(ack, () => {
        const code = newCode();
        // Made first: if the settings are refused, you stay in the room you're in.
        const r = new Room(code, { playerId, name: String(p?.name ?? '') }, { mode: p?.mode, timer: p?.timer, bots: p?.bots, public: p?.public !== false }, broadcast, opts.timing ?? DEFAULT_TIMING);
        r.onGone = (pid) => {
          // Gone for being offline too long: forget where they were, and close the room if it's empty.
          if (roomOfPlayer.get(pid) === r.code) roomOfPlayer.delete(pid);
          if (r.members().length === 0) closeRoom(r);
        };
        r.onBotSay = (seat, text) => sendReaction(r, seat, text);
        leaveCurrentRoom(playerId);
        rooms.set(code, r);
        roomOfPlayer.set(playerId, code);
        broadcast(r);
        return { code };
      }),
    );

    socket.on('room:join', (p, ack) =>
      handle(ack, () => {
        const code = normalizeCode(String(p?.code ?? ''));
        const r = rooms.get(code);
        if (!r) throw new RoomError(`No room with code ${code || '?'}`);
        // In first, then out of the old room: if this one is full, you keep the one you had.
        const seat = r.join(playerId, String(p?.name ?? ''), !!p?.rejoin);
        if (roomOfPlayer.get(playerId) !== code) leaveCurrentRoom(playerId);
        roomOfPlayer.set(playerId, code);
        return { seat };
      }),
    );

    socket.on('room:leave', () => {
      leaveCurrentRoom(playerId);
      socket.emit('room:gone', { reason: 'left' });
    });

    socket.on('rooms:watch', (on) => {
      if (on === true) {
        void socket.join(LIST_WATCHERS);
        socket.emit('rooms:list', roomList());
      } else {
        void socket.leave(LIST_WATCHERS);
      }
    });
    socket.on('room:visibility', (p, ack) => handle(ack, () => (room().setPublic(playerId, p?.public === true), {})));
    socket.on('room:seat', (p, ack) => handle(ack, () => (room().moveSeat(playerId, Number(p.seat)), {})));
    socket.on('room:watch', (ack) => handle(ack, () => (room().watch(playerId), {})));
    socket.on('room:kick', (p, ack) =>
      handle(ack, () => {
        const r = room();
        const out = r.kick(playerId, Number(p?.slot));
        roomOfPlayer.delete(out);
        socketOfPlayer.get(out)?.emit('room:gone', { reason: 'kicked' });
        return {};
      }),
    );
    socket.on('peek:ask', (p, ack) => handle(ack, () => (room().askPeek(playerId, Number(p?.seat)), {})));
    socket.on('peek:answer', (p, ack) => handle(ack, () => (room().answerPeek(playerId, Number(p?.slot), p?.allow === true), {})));
    socket.on('peek:stop', (p, ack) =>
      handle(ack, () => (room().stopPeek(playerId, p?.slot == null ? undefined : Number(p.slot)), {})),
    );
    socket.on('room:mute', (p, ack) => handle(ack, () => (room().hostMute(playerId, Number(p?.slot), !!p?.muted), {})));
    socket.on('room:replay', (p, ack) =>
      handle(ack, () => (room().showReplay(playerId, p?.step == null ? null : Number(p.step)), {})),
    );
    socket.on('room:settings', (p, ack) => handle(ack, () => (room().updateSettings(playerId, p), {})));
    socket.on('room:start', (ack) => handle(ack, () => (room().start(playerId), {})));
    socket.on('room:lobby', (ack) => handle(ack, () => (room().backToLobby(playerId), {})));
    socket.on('game:action', (p, ack) =>
      handle(ack, () => {
        const r = room();
        r.act(playerId, p?.action);
        // Slammed down: the others' tables shake too (the player's own page already did).
        const power = Number(p?.slam);
        if (power > 0 && p.action?.type === 'play') {
          const seat = r.seatOf(playerId);
          const msg = { seat: seat ?? -1, id: Date.now() * 10 + (seat ?? 0), power: Math.min(1, power) };
          for (const m of r.members()) if (m.playerId !== playerId) socketOfPlayer.get(m.playerId)?.emit('room:slam', msg);
        }
        return {};
      }),
    );
    socket.on('game:again', (ack) => handle(ack, () => (room().playAgain(playerId), {})));
    socket.on('game:ready', () => handle(undefined, () => (room().markReady(playerId), {})));
    socket.on('game:react', (p) =>
      handle(undefined, () => {
        const text = String(p?.text ?? '');
        if (!(REACTIONS as readonly string[]).includes(text)) throw new RoomError('Unknown reaction');
        // A little breathing room so nobody can flood the table.
        const now = Date.now();
        if (now - lastReactAt < REACT_GAP_MS) return {};
        lastReactAt = now;
        const r = room();
        const slot = r.slotOf(playerId);
        if (slot === null) throw new RoomError('You are not in this room');
        sendReaction(r, slot, text);
        return {};
      }),
    );

    socket.on('voice:set', (p) => handle(undefined, () => (room().setVoice(playerId, !!p?.on, !!p?.muted), {})));

    socket.on('voice:relay', (ack) => {
      if (typeof ack !== 'function') return;
      // Only for people in a room: the logins cost data, so strangers don't get them.
      if (!roomOfPlayer.has(playerId)) return void ack({ ok: false, error: 'You are not in a room' });
      void relay.servers().then((iceServers) => ack({ ok: true, iceServers }));
    });

    // Setting up a voice connection: pass it to the one player it's for, stamped with who sent it.
    // Both sides must be in voice, so nobody can push a connection on someone who hasn't joined.
    socket.on('voice:signal', (p) =>
      handle(undefined, () => {
        if (!validSignal(p?.data)) throw new RoomError('Bad voice message');
        const r = room();
        const from = r.slotOf(playerId);
        const mine = r.voiceOf(playerId);
        if (from === null || !mine) throw new RoomError('Turn on voice first');
        const to = r.voicePeer(Number(p.to), Number(p.session));
        if (to) socketOfPlayer.get(to)?.emit('voice:signal', { from, session: mine.session, data: p.data });
        return {};
      }),
    );

    socket.on('disconnect', () => {
      if (socketOfPlayer.get(playerId) !== socket) return; // replaced by a newer tab
      socketOfPlayer.delete(playerId);
      const code = roomOfPlayer.get(playerId);
      const r = code ? rooms.get(code) : undefined;
      r?.setConnected(playerId, false);
    });
  });

  // Close rooms nobody has touched for a while.
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const r of rooms.values()) {
      const anyoneHere = r.members().some((m) => m.connected);
      if (!anyoneHere && now - r.lastActivity > ROOM_IDLE_MS) closeRoom(r);
    }
  }, 60_000);
  sweeper.unref();

  const ready = new Promise<number>((res) => {
    http.listen(opts.port ?? 3001, () => {
      const addr = http.address();
      res(typeof addr === 'object' && addr ? addr.port : (opts.port ?? 3001));
    });
  });

  async function close() {
    clearInterval(sweeper);
    if (listTimer) clearTimeout(listTimer);
    for (const r of rooms.values()) r.dispose();
    await new Promise<void>((res) => io.close(() => res()));
  }

  return { http: http as HttpServer, io, rooms, ready, close };
}

/** The shape of a voice message, and not too big. The browsers check the rest. */
function validSignal(d: unknown): d is VoiceSignal {
  if (!d || typeof d !== 'object') return false;
  const s = d as Record<string, unknown>;
  if (JSON.stringify(d).length > VOICE_SIGNAL_MAX) return false;
  if (s.kind === 'description') return (s.type === 'offer' || s.type === 'answer') && typeof s.sdp === 'string';
  if (s.kind === 'candidate') {
    const c = s.candidate as Record<string, unknown> | null;
    return !!c && typeof c === 'object' && typeof c.candidate === 'string';
  }
  return false;
}

// ---------------------------------------------------------------------------
// Static files (the built client), so one service hosts everything.
// ---------------------------------------------------------------------------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
};

function serveStatic(dir: string | undefined, url: string, res: import('node:http').ServerResponse) {
  if (url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    return;
  }
  if (!dir || !existsSync(dir)) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Domino game server');
    return;
  }
  const root = resolve(dir);
  let path: string;
  try {
    path = decodeURIComponent(url.split('?')[0] ?? '/');
  } catch {
    // A broken address (say "/%"): answer it, don't let the error take the server down.
    res.writeHead(400, { 'content-type': 'text/plain' }).end('Bad address');
    return;
  }
  let file = normalize(join(root, path));
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  const cache = file.includes(`${join(root, 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, { 'content-type': type, 'cache-control': cache });
  createReadStream(file)
    .on('error', () => res.destroy()) // the file went away mid-read: just drop this answer
    .pipe(res);
}
