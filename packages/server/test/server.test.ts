import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { ClientToServer, RoomView, ServerToClient } from '@domino/engine';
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
});
