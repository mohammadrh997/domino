import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { canDraw, legalMoves, type ClientToServer, type RoomSummary, type RoomView, type ServerToClient } from '@domino/engine';
import { startServer } from '../src/server';

type Client = Socket<ServerToClient, ClientToServer>;

let server: ReturnType<typeof startServer>;
let url = '';
const clients: Client[] = [];

beforeAll(async () => {
  server = startServer({ port: 0, timing: { botPlayMs: 10, botDrawMs: 5, disconnectGraceMs: 200, autoPassMs: 10 } });
  url = `http://localhost:${await server.ready}`;
});

afterAll(async () => {
  for (const c of clients) c.disconnect();
  await server.close();
});

function client(playerId: string): Client {
  const c: Client = connect(url, { auth: { playerId }, transports: ['websocket'], forceNew: true });
  clients.push(c);
  return c;
}

/** Wait for the next room:state matching `pred`. */
function nextState(c: Client, pred: (v: RoomView) => boolean = () => true): Promise<RoomView> {
  return new Promise((res) => {
    const on = (v: RoomView) => {
      if (pred(v)) {
        c.off('room:state', on);
        res(v);
      }
    };
    c.on('room:state', on);
  });
}

describe('server over sockets', () => {
  it('create, join by code, start, and reconnect into the same seat', async () => {
    const host = client('host-player-1');
    const created = await host.emitWithAck('room:create', { name: 'Host', mode: 'block4', timer: 0 });
    expect(created.ok).toBe(true);
    const code = created.ok ? created.code : '';
    expect(code).toMatch(/^[A-Z2-9]{4}$/);

    const friend = client('friend-player-1');
    const joined = await friend.emitWithAck('room:join', { code: code.toLowerCase(), name: 'Sam' });
    expect(joined).toEqual({ ok: true, seat: 1 });

    const hostSeesGame = nextState(host, (v) => v.phase === 'game');
    const started = await host.emitWithAck('room:start');
    expect(started.ok).toBe(true);
    const hv = await hostSeesGame;
    expect(hv.game!.hand.length).toBe(7);
    expect(hv.seats.map((s) => s.kind)).toEqual(['human', 'human', 'bot', 'bot']);

    // The friend drops and comes back with the same id: same seat, same tiles.
    friend.disconnect();
    await new Promise((r) => setTimeout(r, 50));
    expect(server.rooms.get(code)!.seats[1]!.connected).toBe(false);

    const again = client('friend-player-1');
    const back = await nextState(again, (v) => v.you === 1 && v.game !== null);
    // (Their turn may have been auto-played while away, so compare with the server's copy now.)
    expect(back.game!.hand).toEqual(server.rooms.get(code)!.game!.hands[1]);
    expect(back.game!.hand.length).toBeGreaterThan(0);
    expect(server.rooms.get(code)!.seats[1]!.connected).toBe(true);
  });

  it('a reaction reaches everyone in the room, and unknown text is dropped', async () => {
    const a = client('react-player-a');
    const created = await a.emitWithAck('room:create', { name: 'A', mode: 'draw2', timer: 0 });
    const code = created.ok ? created.code : '';
    const b = client('react-player-b');
    await b.emitWithAck('room:join', { code, name: 'B' });

    const got = new Promise<{ seat: number; text: string }>((res) => b.on('room:reaction', res));
    a.emit('game:react', { text: '<script>' }); // not on the list: ignored
    a.emit('game:react', { text: '😂' });
    expect(await got).toMatchObject({ seat: 0, text: '😂' });
  });

  it('a slammed tile shakes the others\' tables; a gentle one does not', async () => {
    const a = client('slam-player-a');
    const created = await a.emitWithAck('room:create', { name: 'A', mode: 'draw2', timer: 0 });
    const code = created.ok ? created.code : '';
    const b = client('slam-player-b');
    await b.emitWithAck('room:join', { code, name: 'B' });
    const slams: { a: number[][]; b: number[][] } = { a: [], b: [] };
    a.on('room:slam', (s) => slams.a.push([s.seat, s.power]));
    b.on('room:slam', (s) => slams.b.push([s.seat, s.power]));
    const started = nextState(a, (v) => v.phase === 'game');
    await a.emitWithAck('room:start');
    await started;

    const room = server.rooms.get(code)!;
    /** The player whose turn it is plays a tile (drawing first if they have to). Returns their seat. */
    const play = async (slam?: number) => {
      for (;;) {
        const g = room.game!;
        const who = g.current === 0 ? a : b;
        const m = legalMoves(g, g.current)[0];
        if (!m) {
          expect(canDraw(g, g.current)).toBe(true);
          await who.emitWithAck('game:action', { action: { type: 'draw', player: g.current } });
          continue;
        }
        const r = await who.emitWithAck('game:action', { action: { type: 'play', player: g.current, tile: m.tile, end: m.end }, slam });
        expect(r.ok).toBe(true);
        return g.current;
      }
    };
    await play();
    const seat = await play(0.8);
    await new Promise((r) => setTimeout(r, 50));
    expect(seat === 0 ? slams.b : slams.a).toEqual([[seat, 0.8]]);
    expect(seat === 0 ? slams.a : slams.b).toEqual([]);
  });

  it('voice: everyone sees who is in voice and muted; setup messages reach only the player meant', async () => {
    const a = client('voice-player-a');
    const created = await a.emitWithAck('room:create', { name: 'A', mode: 'block4', timer: 0 });
    const code = created.ok ? created.code : '';
    const b = client('voice-player-b');
    await b.emitWithAck('room:join', { code, name: 'B' });
    const c = client('voice-player-c');
    await c.emitWithAck('room:join', { code, name: 'C' });

    // Not in voice yet: a message to someone is refused, even if they are in voice.
    const bInVoice = nextState(a, (v) => v.seats[1]!.voice !== null);
    b.emit('voice:set', { on: true, muted: false });
    const bSession = (await bInVoice).seats[1]!.voice!.session;
    const offer = { kind: 'description', type: 'offer', sdp: 'v=0 fake' } as const;
    let cGot = 0;
    c.on('voice:signal', () => cGot++);
    let bGot: { from: number; session: number }[] = [];
    b.on('voice:signal', (m) => bGot.push(m));
    a.emit('voice:signal', { to: 1, session: bSession, data: offer });

    // A joins; B sees it with A's session, and A's message now goes through to B only.
    const aInVoice = nextState(b, (v) => v.seats[0]!.voice !== null);
    a.emit('voice:set', { on: true, muted: false });
    const aSession = (await aInVoice).seats[0]!.voice!.session;
    expect(aSession).not.toBe(bSession);
    a.emit('voice:signal', { to: 1, session: bSession, data: offer });
    await new Promise((r) => setTimeout(r, 60));
    expect(bGot).toEqual([{ from: 0, session: aSession, data: offer }]);
    expect(cGot).toBe(0);

    // A stale session, or a malformed message, is dropped.
    bGot = [];
    a.emit('voice:signal', { to: 1, session: bSession + 999, data: offer });
    a.emit('voice:signal', { to: 1, session: bSession, data: { kind: 'description', type: 'hack', sdp: 1 } as never });
    a.emit('voice:signal', { to: 1, session: bSession, data: { kind: 'description', type: 'offer', sdp: 'x'.repeat(20_000) } });
    await new Promise((r) => setTimeout(r, 60));
    expect(bGot).toEqual([]);

    // Muting keeps the session; dropping off takes you out of voice.
    const aMuted = nextState(b, (v) => v.seats[0]!.voice?.muted === true);
    a.emit('voice:set', { on: true, muted: true });
    expect((await aMuted).seats[0]!.voice!.session).toBe(aSession);
    const bGone = nextState(a, (v) => v.seats[1]!.voice === null);
    b.disconnect();
    await bGone;
  });

  it('voice: moving seats starts a new voice session', async () => {
    const a = client('voice-move-a');
    const created = await a.emitWithAck('room:create', { name: 'A', mode: 'block4', timer: 0 });
    const code = created.ok ? created.code : '';
    const on = nextState(a, (v) => v.seats[0]!.voice !== null);
    a.emit('voice:set', { on: true, muted: false });
    const before = (await on).seats[0]!.voice!.session;
    const moved = nextState(a, (v) => v.you === 2);
    expect(await a.emitWithAck('room:seat', { seat: 2 })).toEqual({ ok: true });
    const v = await moved;
    expect(v.seats[2]!.voice!.session).not.toBe(before);
    expect(v.seats[0]!.voice).toBeNull();
    expect(code).toBeTruthy();
  });

  it('watchers: join a full table, see no hands, react and talk by their slot', async () => {
    const a = client('watch-player-a');
    const created = await a.emitWithAck('room:create', { name: 'A', mode: 'draw2', timer: 0 });
    const code = created.ok ? created.code : '';
    const b = client('watch-player-b');
    await b.emitWithAck('room:join', { code, name: 'B' });
    const w = client('watch-player-w');
    expect(await w.emitWithAck('room:join', { code, name: 'W' })).toEqual({ ok: true, seat: null });

    const watcherSeesGame = nextState(w, (v) => v.phase === 'game');
    await a.emitWithAck('room:start');
    const wv = await watcherSeesGame;
    expect(wv).toMatchObject({ you: null, watching: true });
    expect(wv.watchers).toEqual([expect.objectContaining({ slot: 4, name: 'W', isYou: true })]);
    expect(wv.game).toMatchObject({ spectating: true, hand: [] });

    // A reaction from the watcher reaches the players, marked with the watcher's slot.
    const got = new Promise<{ seat: number; text: string }>((res) => a.on('room:reaction', res));
    w.emit('game:react', { text: '🔥' });
    expect(await got).toMatchObject({ seat: 4, text: '🔥' });

    // Voice between a player and the watcher.
    const aOn = nextState(w, (v) => v.seats[0]!.voice !== null);
    a.emit('voice:set', { on: true, muted: false });
    const aSession = (await aOn).seats[0]!.voice!.session;
    const wOn = nextState(a, (v) => v.watchers[0]?.voice != null);
    w.emit('voice:set', { on: true, muted: false });
    const wSession = (await wOn).watchers[0]!.voice!.session;
    const signal = new Promise<{ from: number; session: number }>((res) => a.on('voice:signal', res));
    w.emit('voice:signal', { to: 0, session: aSession, data: { kind: 'description', type: 'offer', sdp: 'v=0' } });
    expect(await signal).toMatchObject({ from: 4, session: wSession });
  });

  it('the host removes someone: they are told, and can come back with the code', async () => {
    const a = client('kick-player-a');
    const created = await a.emitWithAck('room:create', { name: 'A', mode: 'block4', timer: 0 });
    const code = created.ok ? created.code : '';
    const b = client('kick-player-b');
    await b.emitWithAck('room:join', { code, name: 'B' });
    expect(await b.emitWithAck('room:kick', { slot: 0 })).toEqual({ ok: false, error: 'Only the host can do that' });
    const gone = new Promise<{ reason: string }>((res) => b.on('room:gone', res));
    expect(await a.emitWithAck('room:kick', { slot: 1 })).toEqual({ ok: true });
    expect(await gone).toEqual({ reason: 'kicked' });
    expect(server.rooms.get(code)!.seats[1]!.kind).toBe('empty');
    expect(await b.emitWithAck('room:join', { code, name: 'B' })).toEqual({ ok: true, seat: 1 });
  });

  it('a wrong code gives a clear error', async () => {
    const c = client('lost-player-1');
    const r = await c.emitWithAck('room:join', { code: 'ZZZZ', name: 'X' });
    expect(r).toEqual({ ok: false, error: 'No room with code ZZZZ' });
  });

  it('refuses connections without a player id', async () => {
    const c: Client = connect(url, { transports: ['websocket'], forceNew: true });
    clients.push(c);
    await new Promise<void>((res) => c.on('disconnect', () => res()));
    expect(c.connected).toBe(false);
  });

  it('health check answers', async () => {
    const r = await fetch(`${url}/health`);
    expect(await r.text()).toBe('ok');
  });

  it('a broken web address gets an answer and the server keeps running', async () => {
    const s = startServer({ port: 0, staticDir: '.' });
    const u = `http://localhost:${await s.ready}`;
    try {
      const bad = await fetch(`${u}/%`);
      expect(bad.status).toBe(400);
      expect(await (await fetch(`${u}/health`)).text()).toBe('ok');
    } finally {
      await s.close();
    }
  });

  it('a failed join keeps you in the room you were in', async () => {
    const a = client('full-room-host');
    const full = await a.emitWithAck('room:create', { name: 'A', mode: 'draw2', timer: 0 });
    const fullCode = full.ok ? full.code : '';
    // Fill it: one more player and four watchers.
    for (let i = 0; i < 5; i++) {
      const r = await client(`full-room-guest-${i}`).emitWithAck('room:join', { code: fullCode, name: `G${i}` });
      expect(r.ok).toBe(true);
    }
    const me = client('full-room-tryer');
    const mine = await me.emitWithAck('room:create', { name: 'Me', mode: 'block4', timer: 0 });
    const myCode = mine.ok ? mine.code : '';
    const tried = await me.emitWithAck('room:join', { code: fullCode, name: 'Me' });
    expect(tried.ok).toBe(false);
    expect(server.rooms.get(myCode)?.slotOf('full-room-tryer')).not.toBeNull();
    // Still in it: room actions work.
    expect((await me.emitWithAck('room:settings', { mode: 'block4', timer: 0 })).ok).toBe(true);
  });

  it('a made-up game mode is refused and you stay where you were', async () => {
    const c = client('proto-mode-player');
    const r = await c.emitWithAck('room:create', { name: 'P', mode: 'toString' as never, timer: 0 });
    expect(r).toEqual({ ok: false, error: 'Unknown game' });
  });

  it('the home page lists rooms: public ones with their code, private ones without, and keeps it up to date', async () => {
    const looker = client('list-looker');
    const nextList = (pred: (l: RoomSummary[]) => boolean) =>
      new Promise<RoomSummary[]>((res) => {
        const on = (l: RoomSummary[]) => {
          if (pred(l)) {
            looker.off('rooms:list', on);
            res(l);
          }
        };
        looker.on('rooms:list', on);
      });
    const first = nextList(() => true);
    looker.emit('rooms:watch', true);
    await first;

    const pub = client('list-public-host');
    const a = await pub.emitWithAck('room:create', { name: 'Pia', mode: 'draw2', timer: 30 });
    const pubCode = a.ok ? a.code : '';
    const priv = client('list-private-host');
    const b = await priv.emitWithAck('room:create', { name: 'Kai', mode: 'block4', timer: 0, public: false });
    const privCode = b.ok ? b.code : '';

    const list = await nextList((l) => l.some((r) => r.host === 'Pia') && l.some((r) => r.host === 'Kai'));
    const p = list.find((r) => r.host === 'Pia')!;
    const k = list.find((r) => r.host === 'Kai')!;
    expect(p).toMatchObject({ code: pubCode, public: true, mode: 'draw2', timer: 30, players: 1, seats: 2, phase: 'lobby' });
    expect(k).toMatchObject({ code: null, public: false, players: 1, seats: 4 });
    expect(k.table).toEqual([{ name: 'Kai', bot: false }, null, null, null]);
    expect(JSON.stringify(list)).not.toContain(privCode);

    // Only the host can change it; when they do, the list follows.
    const guest = client('list-guest');
    await guest.emitWithAck('room:join', { code: pubCode, name: 'G' });
    expect(await guest.emitWithAck('room:visibility', { public: false })).toEqual({ ok: false, error: expect.any(String) });
    const hidden = nextList((l) => l.find((r) => r.host === 'Pia')?.code === null);
    expect((await pub.emitWithAck('room:visibility', { public: false })).ok).toBe(true);
    expect((await hidden).find((r) => r.host === 'Pia')!.players).toBe(2);

    // Gone from the list once everyone leaves.
    const gone = nextList((l) => !l.some((r) => r.host === 'Kai'));
    priv.emit('room:leave');
    await gone;

    // Stop watching: no more lists.
    looker.emit('rooms:watch', false);
    let more = 0;
    looker.on('rooms:list', () => more++);
    await new Promise((r) => setTimeout(r, 50));
    await pub.emitWithAck('room:visibility', { public: true });
    await new Promise((r) => setTimeout(r, 600));
    expect(more).toBe(0);
  });

  it('a seated player can get up and watch mid-game; a bot plays their tiles and a watcher can take over', async () => {
    const host = client('watch-mid-host');
    const created = await host.emitWithAck('room:create', { name: 'H', mode: 'draw2', timer: 0 });
    const code = created.ok ? created.code : '';
    const friend = client('watch-mid-friend');
    await friend.emitWithAck('room:join', { code, name: 'F' });
    await host.emitWithAck('room:start');
    expect((await friend.emitWithAck('room:watch')).ok).toBe(true);
    const r = server.rooms.get(code)!;
    expect(r.seats[1]!.kind).toBe('bot');
    expect(r.watchers.map((w) => w.name)).toEqual(['F']);
    expect((await friend.emitWithAck('room:seat', { seat: 1 })).ok).toBe(true);
    expect(r.seats[1]).toMatchObject({ kind: 'human', name: 'F' });
  });
});
