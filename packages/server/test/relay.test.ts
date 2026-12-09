import { describe, expect, it, vi } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { ClientToServer, ServerToClient } from '@domino/engine';
import { cleanServers, makeRelay, relayKeysFromEnv } from '../src/relay';
import { startServer } from '../src/server';

const CLOUDFLARE_ANSWER = {
  iceServers: [
    {
      urls: [
        'stun:stun.cloudflare.com:3478',
        'stun:stun.cloudflare.com:53',
        'turn:turn.cloudflare.com:3478?transport=udp',
        'turn:turn.cloudflare.com:53?transport=udp',
        'turns:turn.cloudflare.com:443?transport=tcp',
      ],
      username: 'user',
      credential: 'pass',
    },
  ],
};

function fakeFetch(answer: () => Response) {
  return vi.fn(async () => answer()) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe('voice relay', () => {
  it('is off without both Cloudflare keys', async () => {
    expect(relayKeysFromEnv({})).toBeNull();
    expect(relayKeysFromEnv({ CLOUDFLARE_TURN_KEY_ID: 'k' })).toBeNull();
    expect(relayKeysFromEnv({ CLOUDFLARE_TURN_KEY_ID: ' k ', CLOUDFLARE_TURN_API_TOKEN: 't' })).toEqual({ keyId: 'k', apiToken: 't' });
    const f = fakeFetch(() => Response.json(CLOUDFLARE_ANSWER));
    expect(await makeRelay(null, f).servers()).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it('drops the port 53 addresses browsers refuse, and junk', () => {
    expect(cleanServers(CLOUDFLARE_ANSWER.iceServers)).toEqual([
      {
        urls: ['stun:stun.cloudflare.com:3478', 'turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'],
        username: 'user',
        credential: 'pass',
      },
    ]);
    expect(cleanServers('nope')).toEqual([]);
    expect(cleanServers([{ urls: 5 }, null])).toEqual([]);
  });

  it('asks Cloudflare once and reuses the login, and keeps the old one if Cloudflare fails', async () => {
    let ok = true;
    const f = fakeFetch(() => (ok ? Response.json(CLOUDFLARE_ANSWER) : new Response('', { status: 500 })));
    const relay = makeRelay({ keyId: 'key', apiToken: 'secret' }, f);
    const [a, b] = await Promise.all([relay.servers(), relay.servers()]);
    expect(a).toHaveLength(1);
    expect(b).toEqual(a);
    expect(f).toHaveBeenCalledTimes(1);
    const [address, init] = f.mock.calls[0]!;
    expect(address).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/key/credentials/generate-ice-servers');
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer secret' });

    // A day later the login is old: Cloudflare is down, so the old one is kept, and not asked again right away.
    ok = false;
    const later = Date.now() + 13 * 3600_000;
    expect(await relay.servers(later)).toEqual(a);
    expect(await relay.servers(later)).toEqual(a);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('only people in a room get the relay logins', async () => {
    const f = fakeFetch(() => Response.json(CLOUDFLARE_ANSWER));
    const server = startServer({ port: 0, relay: makeRelay({ keyId: 'key', apiToken: 'secret' }, f) });
    const c: Socket<ServerToClient, ClientToServer> = connect(`http://localhost:${await server.ready}`, {
      auth: { playerId: 'relay-player-1' },
      transports: ['websocket'],
      forceNew: true,
    });
    try {
      expect(await c.emitWithAck('voice:relay')).toEqual({ ok: false, error: 'You are not in a room' });
      await c.emitWithAck('room:create', { name: 'A', mode: 'block4', timer: 0 });
      const r = await c.emitWithAck('voice:relay');
      expect(r.ok && r.iceServers[0]!.username).toBe('user');
    } finally {
      c.disconnect();
      await server.close();
    }
  });
});
