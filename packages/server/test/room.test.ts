import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { legalMoves, canDraw, BOT_LINES } from '@domino/engine';
import { Room, type RoomTiming } from '../src/room';

const timing: RoomTiming = { botPlayMs: 100, botDrawMs: 50, disconnectGraceMs: 5_000, autoPassMs: 300 };

function makeRoom(mode: 'block4' | 'draw2' = 'block4', timer = 0) {
  const changes = vi.fn();
  const room = new Room('ABCD', { playerId: 'host-id-1', name: 'Host' }, { mode, timer }, changes, timing);
  return { room, changes };
}

/** Make whoever's turn it is (a human) do something legal. */
function humanMove(room: Room, playerId: string) {
  const g = room.game!;
  const seat = room.seatOf(playerId)!;
  const moves = legalMoves(g, seat);
  if (moves.length) room.act(playerId, { type: 'play', player: seat, tile: moves[0]!.tile, end: moves[0]!.end });
  else if (canDraw(g, seat)) room.act(playerId, { type: 'draw', player: seat });
  else room.act(playerId, { type: 'pass', player: seat });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('bot level', () => {
  it('is Hard by default; only the host changes it; unknown levels are ignored', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    expect(room.viewFor('friend-id-1').bots).toBe('hard');
    expect(() => room.updateSettings('friend-id-1', { mode: 'block4', timer: 0, bots: 'easy' })).toThrow(/host/);
    room.updateSettings('host-id-1', { mode: 'block4', timer: 0, bots: 'easy' });
    expect(room.viewFor('friend-id-1').bots).toBe('easy');
    room.updateSettings('host-id-1', { mode: 'block4', timer: 0, bots: 'genius' as never });
    expect(room.bots).toBe('easy');
    // An older page that doesn't send a level keeps the current one.
    room.updateSettings('host-id-1', { mode: 'block4', timer: 30 });
    expect(room.bots).toBe('easy');
  });

  it('the level chosen when the room is made is used', () => {
    const room = new Room('WXYZ', { playerId: 'host-id-2', name: 'H' }, { mode: 'block4', timer: 0, bots: 'normal' }, () => {}, timing);
    expect(room.bots).toBe('normal');
    room.dispose();
  });
});

describe('seats', () => {
  it('host gets seat 0, friends fill the next free seats', () => {
    const { room } = makeRoom();
    expect(room.join('friend-id-1', 'Sam')).toBe(1);
    expect(room.join('friend-id-2', 'Ali')).toBe(2);
    expect(room.viewFor('friend-id-1').seats.map((s) => s.kind)).toEqual(['human', 'human', 'human', 'empty']);
  });

  it('joining again with the same id returns the same seat', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    expect(room.join('friend-id-1', 'Sam')).toBe(1);
    expect(room.humans()).toHaveLength(2);
  });

  it('a full table lets newcomers watch, up to four; after that the room is full', () => {
    const { room } = makeRoom('draw2');
    room.join('friend-id-1', 'Sam');
    for (let i = 0; i < 4; i++) expect(room.join(`watcher-id-${i}`, `W${i}`)).toBeNull();
    expect(room.watchers.map((w) => w.slot)).toEqual([4, 5, 6, 7]);
    expect(room.viewFor('watcher-id-0')).toMatchObject({ you: null, watching: true });
    expect(() => room.join('friend-id-2', 'Ali')).toThrow(/full/);
    // Rejoining as the same watcher doesn't take another place.
    expect(room.join('watcher-id-0', 'W0')).toBeNull();
    expect(room.watchers).toHaveLength(4);
  });

  it('in the room, players can get up to watch and watchers can sit down', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.watch('friend-id-1');
    expect(room.seats[1]!.kind).toBe('empty');
    expect(room.watcherOf('friend-id-1')?.slot).toBe(4);
    expect(() => room.moveSeat('friend-id-1', 0)).toThrow(/taken/);
    room.moveSeat('friend-id-1', 3);
    expect(room.seatOf('friend-id-1')).toBe(3);
    expect(room.watchers).toHaveLength(0);
  });

  it('the host can watch and still runs the room; nobody seated means no start', () => {
    const { room } = makeRoom();
    room.watch('host-id-1');
    expect(room.viewFor('host-id-1').isHost).toBe(true);
    expect(() => room.start('host-id-1')).toThrow(/sit at the table/);
    // The host leaves: a watcher becomes host if nobody is seated.
    room.join('watcher-id-1', 'W');
    room.leave('host-id-1');
    expect(room.hostId).toBe('watcher-id-1');
  });

  it('players can move to an empty seat to pick their partner', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam'); // seat 1 = other team
    room.moveSeat('friend-id-1', 2); // seat 2 = host's partner
    expect(room.seatOf('friend-id-1')).toBe(2);
    expect(() => room.moveSeat('friend-id-1', 0)).toThrow(/taken/);
  });

  it('only the host changes settings; too many players for 2p is refused', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.join('friend-id-2', 'Ali');
    expect(() => room.updateSettings('friend-id-1', { mode: 'draw2', timer: 15 })).toThrow(/host/);
    expect(() => room.updateSettings('host-id-1', { mode: 'draw2', timer: 15 })).toThrow(/3 players/);
    room.leave('friend-id-2');
    room.updateSettings('host-id-1', { mode: 'draw2', timer: 15 });
    expect(room.seats).toHaveLength(2);
    expect(room.timer).toBe(15);
  });

  it('host leaving hands host to someone else', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.leave('host-id-1');
    expect(room.viewFor('friend-id-1').isHost).toBe(true);
  });

  it('a host offline for a while hands the room to someone who is here', () => {
    const room = new Room('HOST', { playerId: 'host-id-1', name: 'Host' }, { mode: 'block4', timer: 0 }, () => {}, {
      ...timing,
      hostGraceMs: 1_000,
    });
    room.join('friend-id-1', 'Sam');
    room.setConnected('host-id-1', false);
    vi.advanceTimersByTime(999);
    expect(room.viewFor('friend-id-1').isHost).toBe(false);
    vi.advanceTimersByTime(1);
    expect(room.viewFor('friend-id-1').isHost).toBe(true);
    expect(room.viewFor('host-id-1').isHost).toBe(false);
  });

  it('a host who comes back in time stays the host', () => {
    const room = new Room('HOST', { playerId: 'host-id-1', name: 'Host' }, { mode: 'block4', timer: 0 }, () => {}, {
      ...timing,
      hostGraceMs: 1_000,
    });
    room.join('friend-id-1', 'Sam');
    room.setConnected('host-id-1', false);
    vi.advanceTimersByTime(500);
    room.setConnected('host-id-1', true);
    vi.advanceTimersByTime(5_000);
    expect(room.viewFor('host-id-1').isHost).toBe(true);
  });

  it('a host alone in the room keeps it while offline', () => {
    const room = new Room('HOST', { playerId: 'host-id-1', name: 'Host' }, { mode: 'block4', timer: 0 }, () => {}, {
      ...timing,
      hostGraceMs: 1_000,
    });
    room.join('friend-id-1', 'Sam');
    room.setConnected('friend-id-1', false);
    room.setConnected('host-id-1', false);
    vi.advanceTimersByTime(5_000);
    expect(room.viewFor('host-id-1').isHost).toBe(true);
  });

  it('someone offline for two minutes is taken out of the room; back in time, they keep their place', () => {
    const { room } = makeRoom();
    const gone = vi.fn();
    room.onGone = gone;
    room.join('friend-id-1', 'Sam');
    room.join('friend-id-2', 'Lee');
    room.setConnected('friend-id-1', false);
    room.setConnected('friend-id-2', false);
    vi.advanceTimersByTime(60_000);
    room.join('friend-id-2', 'Lee'); // back in time
    vi.advanceTimersByTime(60_000);
    expect(room.seatOf('friend-id-1')).toBeNull();
    expect(room.seats[1]!.kind).toBe('empty');
    expect(room.seatOf('friend-id-2')).toBe(2);
    expect(gone).toHaveBeenCalledWith('friend-id-1');
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('watchers who drop off are taken out too; mid-game a seat waits for the bot to take it over', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.join('watcher-id-1', 'Kim');
    room.setConnected('watcher-id-1', false);
    room.setConnected('friend-id-1', false);
    vi.advanceTimersByTime(121_000);
    expect(room.watcherOf('watcher-id-1')).toBeNull();
    // Mid-game Sam keeps the seat until the turn clock hands it to a bot.
    expect(room.seatOf('friend-id-1')).toBe(1);
    // Back in the room screen, Sam is counted down like everyone else.
    room.backToLobby('host-id-1');
    vi.advanceTimersByTime(121_000);
    expect(room.seatOf('friend-id-1')).toBeNull();
  });

  it('unknown game modes are refused, even ones that look like built-in names', () => {
    expect(() => new Room('BAD1', { playerId: 'host-id-1', name: 'H' }, { mode: 'toString' as never, timer: 0 }, () => {}, timing)).toThrow(/Unknown game/);
    const { room } = makeRoom();
    expect(() => room.updateSettings('host-id-1', { mode: '__proto__' as never, timer: 0 })).toThrow(/Unknown game/);
    expect(room.mode).toBe('block4');
  });
});

describe('moves from the network', () => {
  it('junk moves are refused and the game carries on', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    const g = room.game!;
    const seat = g.current;
    const pid = seat === 0 ? 'host-id-1' : seat === 1 ? 'friend-id-1' : null;
    const who = pid ?? 'host-id-1';
    const me = room.seatOf(who)!;
    for (const junk of [
      null,
      'pass',
      { type: 'explode', player: me },
      { type: 'play', player: me, tile: [9, 9], end: 'left' },
      { type: 'play', player: me, tile: [1, 2], end: 'middle' },
      { type: 'play', player: '0', tile: 'xx', end: 'left' },
    ]) {
      expect(() => room.act(who, junk)).toThrow();
    }
    expect(room.game).toBe(g);
  });

  it('only the fields a move needs are kept', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    for (let i = 0; i < 20 && room.seatOf('host-id-1') !== room.game!.current; i++) vi.advanceTimersByTime(timing.botPlayMs);
    const g = room.game!;
    if (g.current !== 0 || g.phase !== 'playing') return; // round ended before our turn; nothing to check
    const moves = legalMoves(g, 0);
    const raw = moves.length
      ? { type: 'play', player: 0, tile: moves[0]!.tile, end: moves[0]!.end, extra: 'x'.repeat(1000) }
      : { type: canDraw(g, 0) ? 'draw' : 'pass', player: 0, extra: 'x'.repeat(1000) };
    room.act('host-id-1', raw);
    const stored = room.game!.actions.find((a) => a.player === 0)!;
    expect(stored).toBeDefined();
    expect(JSON.stringify(stored)).not.toContain('extra');
  });
});

describe('playing', () => {
  it('only the host can start; empty seats become bots', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    expect(() => room.start('friend-id-1')).toThrow(/host/);
    room.start('host-id-1');
    expect(room.seats.map((s) => s.kind)).toEqual(['human', 'human', 'bot', 'bot']);
    expect(room.game).not.toBeNull();
  });

  it('each player sees only their own hand', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    const v = room.viewFor('friend-id-1');
    expect(v.you).toBe(1);
    expect(v.game!.hand).toEqual(room.game!.hands[1]);
    const json = JSON.stringify(v);
    for (const p of [0, 2, 3]) {
      // Another player's hand never appears as a list in the payload.
      expect(json).not.toContain(JSON.stringify(room.game!.hands[p]));
    }
  });

  it('you cannot play for someone else', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    expect(() => room.act('friend-id-1', { type: 'pass', player: 0 })).toThrow(/seat/);
  });

  it('bots take their turns on their own', () => {
    const { room } = makeRoom('draw2');
    room.start('host-id-1');
    for (let i = 0; i < 200 && room.game!.phase === 'playing'; i++) {
      if (room.game!.current === 0) humanMove(room, 'host-id-1');
      else vi.advanceTimersByTime(timing.botPlayMs);
    }
    expect(room.game!.phase).not.toBe('playing');
  });

  it('the turn clock plays for you when it runs out', () => {
    // Deal until the host's first turn has a tile to play (with nothing to play, the
    // game passes for you at once and the clock never starts).
    let room!: Room;
    for (let tries = 0; tries < 50; tries++) {
      room = makeRoom('block4', 15).room;
      room.start('host-id-1');
      // Let bots play until it's the host's turn.
      for (let i = 0; i < 20 && room.game!.current !== 0; i++) vi.advanceTimersByTime(timing.botPlayMs);
      if (room.game!.current === 0 && legalMoves(room.game!, 0).length > 0) break;
      room.dispose();
    }
    expect(room.game!.current).toBe(0);
    expect(room.viewFor('host-id-1').turnRemainingMs).toBeGreaterThan(14_000);
    const tilesBefore = room.game!.hands[0]!.length;
    const lineBefore = room.game!.line.length;
    vi.advanceTimersByTime(15_000);
    const g = room.game!;
    const played = g.line.length > lineBefore;
    expect(played || g.current !== 0 || g.phase !== 'playing').toBe(true);
    if (played) expect(g.hands[0]!.length).toBe(tilesBefore - 1);
    expect(room.log.at(-1)!.text + room.log.at(-2)!.text).toMatch(/time's up/);
  });

  it('a disconnected player is played for after a grace period, even with no clock', () => {
    const { room } = makeRoom('block4', 0);
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.setConnected('friend-id-1', false);
    for (let i = 0; i < 200 && room.game!.phase === 'playing'; i++) {
      const cur = room.game!.current;
      if (cur === 0) humanMove(room, 'host-id-1');
      else if (cur === 1) vi.advanceTimersByTime(timing.disconnectGraceMs);
      else vi.advanceTimersByTime(timing.botPlayMs);
    }
    expect(room.game!.phase).not.toBe('playing');
  });

  it('reconnecting keeps your seat and your tiles', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    const hand = room.game!.hands[1];
    room.setConnected('friend-id-1', false);
    expect(room.join('friend-id-1', 'Sam')).toBe(1);
    expect(room.viewFor('friend-id-1').game!.hand).toEqual(hand);
    expect(room.seats[1]!.connected).toBe(true);
  });

  it('leaving mid-game hands your tiles to a bot; a newcomer can take that seat', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.leave('friend-id-1');
    expect(room.seats[1]!.kind).toBe('bot');
    // Arriving mid-game you watch first, and can take over a bot when you like.
    expect(room.join('friend-id-9', 'Late')).toBeNull();
    expect(() => room.moveSeat('friend-id-9', 0)).toThrow(/taken/);
    room.moveSeat('friend-id-9', 1);
    expect(room.seats[1]!.name).toBe('Late');
    expect(room.seatOf('friend-id-9')).toBe(1);
  });

  it('a watcher sees the table but no hands until the round ends', () => {
    const { room } = makeRoom();
    room.start('host-id-1');
    room.join('watcher-id-1', 'W');
    const v = room.viewFor('watcher-id-1');
    expect(v.game).toMatchObject({ spectating: true, hand: [], legalMoves: [], canDraw: false, canPass: false });
    expect(JSON.stringify(v)).not.toContain(JSON.stringify(room.game!.hands[1]));
  });

  it('getting up mid-game: a bot plays your tiles and you watch', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.watch('friend-id-1');
    expect(room.seats[1]!.kind).toBe('bot');
    expect(room.viewFor('friend-id-1').game!.spectating).toBe(true);
  });

  it('if you leave on your turn, the bot replacing you plays right away', () => {
    const { room } = makeRoom('block4', 45);
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    // Bots play until it's a human's turn.
    for (let i = 0; i < 20 && room.seats[room.game!.current]!.kind === 'bot'; i++) vi.advanceTimersByTime(timing.botPlayMs);
    const leaver = room.game!.current === 0 ? 'host-id-1' : 'friend-id-1';
    const seat = room.game!.current;
    const line = room.game!.line.length;
    room.leave(leaver);
    vi.advanceTimersByTime(timing.botPlayMs);
    expect(room.game!.current !== seat || room.game!.line.length > line || room.game!.phase !== 'playing').toBe(true);
  });

  it("taking over a bot's seat on its turn hands the turn to you, not the bot", () => {
    // Deal until the bot's seat has a tile to play (with nothing to play, it passes at once).
    let room!: Room;
    for (let tries = 0; tries < 50; tries++) {
      room = makeRoom('block4', 0).room;
      room.start('host-id-1');
      for (let i = 0; i < 20 && room.game!.current === 0; i++) humanMove(room, 'host-id-1');
      if (legalMoves(room.game!, room.game!.current).length > 0) break;
      room.dispose();
    }
    const seat = room.game!.current;
    expect(room.seats[seat]!.kind).toBe('bot');
    // A friend joins (watching), then takes over the bot whose turn it is.
    expect(room.join('friend-id-1', 'Sam')).toBeNull();
    room.moveSeat('friend-id-1', seat);
    expect(room.seatOf('friend-id-1')).toBe(seat);
    const line = room.game!.line.length;
    vi.advanceTimersByTime(10_000);
    expect(room.game!.current).toBe(seat);
    expect(room.game!.line.length).toBe(line);
  });

  it('a player who cannot play passes on their own', () => {
    const { room } = makeRoom('block4', 0);
    room.start('host-id-1');
    // Force a position where the host is stuck: ends 6 … 6 and no six in hand.
    const g = room.game!;
    room.game = {
      ...g,
      current: 0,
      mustOpenWith: null,
      line: [{ tile: [6, 6], left: 6, right: 6, player: 1, order: 0 }],
      hands: [[[0, 0]], [[6, 1]], [[1, 1]], [[2, 2]]],
    };
    (room as unknown as { schedule(): void }).schedule();
    vi.advanceTimersByTime(timing.autoPassMs);
    expect(room.game!.current).toBe(1);
    expect(room.log.at(-1)!.text).toBe('Host passed');
  });

  it('next round starts once every connected player is ready', () => {
    const { room } = makeRoom('draw2');
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    for (let i = 0; i < 200 && room.game!.phase === 'playing'; i++) {
      humanMove(room, room.game!.current === 0 ? 'host-id-1' : 'friend-id-1');
    }
    if (room.game!.phase === 'gameOver') return; // can't happen in one round of 2p, but be safe
    expect(room.game!.phase).toBe('roundOver');
    room.markReady('host-id-1');
    expect(room.game!.phase).toBe('roundOver');
    room.markReady('friend-id-1');
    expect(room.game!.phase).toBe('playing');
    expect(room.game!.round).toBe(2);
  });

  it("between rounds a watcher can take a bot's seat, and the next round waits for them too", () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    for (let i = 0; i < 500 && room.game!.phase === 'playing'; i++) {
      const cur = room.game!.current;
      if (cur === 0) humanMove(room, 'host-id-1');
      else if (cur === 1) humanMove(room, 'friend-id-1');
      else vi.advanceTimersByTime(timing.botPlayMs);
    }
    expect(room.game!.phase).not.toBe('playing');
    room.join('watcher-id-1', 'Wes');
    room.markReady('host-id-1');
    room.moveSeat('watcher-id-1', 2);
    room.markReady('friend-id-1');
    expect(room.seats[2]).toMatchObject({ kind: 'human', name: 'Wes' });
    expect(room.viewFor('watcher-id-1').game!.spectating).toBe(false);
    // Everyone else is ready: it waits for Wes.
    expect(room.game!.phase).not.toBe('playing');
    room.markReady('watcher-id-1');
    expect(room.game!.phase).toBe('playing');
  });

  it('bots get different names from the list', () => {
    const { room } = makeRoom();
    room.start('host-id-1');
    const bots = room.seats.filter((s) => s.kind === 'bot').map((s) => s.name);
    expect(bots).toHaveLength(3);
    expect(new Set(bots).size).toBe(3);
    for (const n of bots) expect(n).not.toMatch(/^Bot /);
  });

  it('a rematch starts once everyone taps Rematch', () => {
    const { room } = makeRoom('draw2');
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.game = { ...room.game!, phase: 'gameOver', scores: [100, 20], winningTeam: 0 };
    room.markReady('friend-id-1');
    expect(room.game!.phase).toBe('gameOver');
    expect(room.viewFor('host-id-1').ready).toEqual([1]);
    room.markReady('host-id-1');
    expect(room.game!.phase).toBe('playing');
    expect(room.game!.round).toBe(1);
    expect(room.game!.scores).toEqual([0, 0]);
  });

  it('a player dropping out does not hold up the next round', () => {
    const { room } = makeRoom('draw2');
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    for (let i = 0; i < 200 && room.game!.phase === 'playing'; i++) {
      humanMove(room, room.game!.current === 0 ? 'host-id-1' : 'friend-id-1');
    }
    room.markReady('host-id-1');
    room.setConnected('friend-id-1', false);
    expect(room.game!.round).toBe(2);
  });

  it('back to the room clears bots and the game', () => {
    const { room } = makeRoom();
    room.start('host-id-1');
    room.backToLobby('host-id-1');
    expect(room.game).toBeNull();
    expect(room.seats.map((s) => s.kind)).toEqual(['human', 'empty', 'empty', 'empty']);
  });
});

describe('running out of time', () => {
  /** Play the game on: the host moves, everyone else is left to the clocks. Notes the friend's clock each turn. */
  function playOn(room: Room, until: () => boolean, clocks: number[]) {
    for (let i = 0; i < 600 && !until(); i++) {
      const g = room.game!;
      if (g.phase !== 'playing') {
        room.markReady('host-id-1');
        room.markReady('friend-id-1');
        continue;
      }
      if (g.current === 0) {
        humanMove(room, 'host-id-1');
        continue;
      }
      const total = room.viewFor('host-id-1').turnTotalMs;
      if (total !== null && room.seats[1]!.kind === 'human') clocks.push(total);
      vi.advanceTimersByTime(total ?? Math.max(timing.autoPassMs, timing.botPlayMs));
    }
  }

  it('offline: twice out of time halves the clock, and the third time a bot takes the seat', () => {
    const { room } = makeRoom('draw2', 30);
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.setConnected('friend-id-1', false);
    const clocks: number[] = [];
    playOn(room, () => room.seats[1]!.kind !== 'human', clocks);
    // Offline, the clock is the shorter grace period; then half of it.
    expect(clocks).toEqual([timing.disconnectGraceMs, timing.disconnectGraceMs, timing.disconnectGraceMs / 2]);
    expect(room.seats[1]!.kind).toBe('bot');
    expect(room.log.map((l) => l.text).join('\n')).toMatch(/Sam is offline; a bot took their seat/);
    // Back online, they're watching and can take their seat back from the bot.
    expect(room.watcherOf('friend-id-1')).toMatchObject({ connected: false });
    room.setConnected('friend-id-1', true);
    room.moveSeat('friend-id-1', 1);
    expect(room.seatOf('friend-id-1')).toBe(1);
  });

  it('a bot took your seat and you never came back: two minutes later you are out of the room', () => {
    const { room } = makeRoom('draw2', 30);
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.setConnected('friend-id-1', false);
    playOn(room, () => room.seats[1]!.kind !== 'human', []);
    expect(room.watcherOf('friend-id-1')).not.toBeNull();
    vi.advanceTimersByTime(121_000);
    expect(room.watcherOf('friend-id-1')).toBeNull();
  });

  it('online but not playing: a shorter clock, never replaced; playing yourself brings the full clock back', () => {
    const { room } = makeRoom('draw2', 30);
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    const clocks: number[] = [];
    playOn(room, () => clocks.length >= 4, clocks);
    expect(clocks).toEqual([30_000, 30_000, 15_000, 15_000]);
    expect(room.seats[1]!.kind).toBe('human');
    // Their move now: they play, and next time it's the full clock again.
    playOn(room, () => room.game!.phase === 'playing' && room.game!.current === 1, []);
    humanMove(room, 'friend-id-1');
    const after: number[] = [];
    playOn(room, () => after.length >= 1, after);
    expect(after).toEqual([30_000]);
  });

  it('coming back online keeps the seat; only playing brings the full clock back', () => {
    const { room } = makeRoom('draw2', 30);
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.setConnected('friend-id-1', false);
    const clocks: number[] = [];
    playOn(room, () => clocks.length >= 2, clocks);
    room.setConnected('friend-id-1', true);
    playOn(room, () => clocks.length >= 4, clocks);
    expect(clocks.slice(2)).toEqual([15_000, 15_000]);
    expect(room.seats[1]!.kind).toBe('human'); // online: never replaced
  });

  it('dropping off and coming back during your turn never adds time', () => {
    const { room } = makeRoom('draw2', 30);
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    playOn(room, () => room.game!.phase === 'playing' && room.game!.current === 1, []);
    vi.advanceTimersByTime(25_000);
    room.setConnected('friend-id-1', false);
    room.setConnected('friend-id-1', true);
    expect(room.viewFor('host-id-1').turnRemainingMs).toBe(5_000);
    // Offline near the end: still the turn's own deadline, not a fresh grace period.
    room.setConnected('friend-id-1', false);
    expect(room.viewFor('host-id-1').turnRemainingMs).toBe(5_000);
    // Someone else dropping off doesn't touch Sam's clock either.
    room.setConnected('host-id-1', false);
    expect(room.viewFor('friend-id-1').turnRemainingMs).toBe(5_000);
  });

  it("taking over a bot's seat on its turn gives you a full clock", () => {
    // Deal until the bot's seat has a tile to play (with nothing to play, the turn passes
    // at once and there is no clock to check).
    let room!: Room;
    for (let tries = 0; tries < 50; tries++) {
      room = makeRoom('block4', 30).room;
      room.start('host-id-1');
      for (let i = 0; i < 20 && room.seats[room.game!.current]!.kind !== 'bot'; i++) humanMove(room, 'host-id-1');
      if (legalMoves(room.game!, room.game!.current).length > 0) break;
      room.dispose();
    }
    const botSeat = room.game!.current;
    room.join('watcher-id-1', 'Wes');
    vi.advanceTimersByTime(Math.min(timing.botPlayMs, timing.botDrawMs) - 10);
    room.moveSeat('watcher-id-1', botSeat);
    expect(room.viewFor('watcher-id-1').turnRemainingMs).toBe(30_000);
  });

  it('going offline early on: the grace period counts from when you dropped', () => {
    const { room } = makeRoom('draw2', 30);
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    playOn(room, () => room.game!.phase === 'playing' && room.game!.current === 1, []);
    vi.advanceTimersByTime(2_000);
    room.setConnected('friend-id-1', false);
    expect(room.viewFor('host-id-1')).toMatchObject({ turnRemainingMs: timing.disconnectGraceMs, turnTotalMs: timing.disconnectGraceMs });
  });
});

describe('host controls', () => {
  it('the host can remove a player: in the room their seat opens up', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.join('friend-id-2', 'Ali');
    expect(() => room.kick('friend-id-1', 2)).toThrow(/host/);
    expect(() => room.kick('host-id-1', 0)).toThrow(/yourself/);
    expect(() => room.kick('host-id-1', 3)).toThrow(/Nobody/);
    expect(room.kick('host-id-1', 2)).toBe('friend-id-2');
    expect(room.seats[2]!.kind).toBe('empty');
    // They can come back with the code.
    expect(room.join('friend-id-2', 'Ali')).toBe(2);
  });

  it('mid-game a bot keeps their tiles; watchers can be removed too', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.join('watcher-id-1', 'Wes');
    room.kick('host-id-1', 1);
    expect(room.seats[1]!.kind).toBe('bot');
    expect(room.game!.hands[1]!.length).toBeGreaterThan(0);
    expect(room.kick('host-id-1', 4)).toBe('watcher-id-1');
    expect(room.watchers).toHaveLength(0);
  });

  it("a removed player's page can't put them back by itself; typing the code can", () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.setConnected('friend-id-1', false);
    room.kick('host-id-1', 1);
    expect(() => room.join('friend-id-1', 'Sam', true)).toThrow(/removed/);
    expect(room.seats[1]!.kind).toBe('empty');
    expect(room.join('friend-id-1', 'Sam')).toBe(1);
    // Back in for real: dropping off and reconnecting works again.
    expect(room.join('friend-id-1', 'Sam', true)).toBe(1);
  });

  it('someone muted by the host who becomes host is unmuted', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.hostMute('host-id-1', 1, true);
    room.leave('host-id-1');
    expect(room.hostId).toBe('friend-id-1');
    room.setVoice('friend-id-1', true, false);
    expect(room.voiceOf('friend-id-1')!.muted).toBe(false);
  });

  it('leaving and coming back does not undo the host mute', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.hostMute('host-id-1', 1, true);
    room.leave('friend-id-1');
    room.join('friend-id-1', 'Sam');
    room.setVoice('friend-id-1', true, false);
    expect(room.viewFor('host-id-1').seats[1]).toMatchObject({ hostMuted: true, voice: { muted: true } });
    room.kick('host-id-1', 1);
    room.join('friend-id-1', 'Sam');
    expect(room.viewFor('host-id-1').seats[1]!.hostMuted).toBe(true);
  });

  it('the host can mute someone; they stay muted until the host lets them talk', () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.setVoice('friend-id-1', true, false);
    expect(() => room.hostMute('friend-id-1', 0, true)).toThrow(/host/);
    room.hostMute('host-id-1', 1, true);
    expect(room.viewFor('host-id-1').seats[1]!).toMatchObject({ hostMuted: true, voice: { muted: true } });
    room.setVoice('friend-id-1', true, false); // tries to unmute
    expect(room.voiceOf('friend-id-1')!.muted).toBe(true);
    // Still muted after getting up to watch.
    room.watch('friend-id-1');
    expect(room.viewFor('host-id-1').watchers[0]!.hostMuted).toBe(true);
    room.hostMute('host-id-1', 4, false);
    room.setVoice('friend-id-1', true, false);
    expect(room.voiceOf('friend-id-1')!.muted).toBe(false);
  });
});

describe('stepping back through a finished round', () => {
  function finishRound() {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    for (let i = 0; i < 500 && room.game!.phase === 'playing'; i++) {
      const seat = room.game!.current;
      const id = room.seats[seat]!.playerId;
      if (room.seats[seat]!.kind === 'human' && id) humanMove(room, id);
      else vi.advanceTimersByTime(200);
    }
    expect(room.game!.phase).not.toBe('playing');
    return room;
  }

  it('the host steps everyone back and forward; others only watch', () => {
    const room = finishRound();
    expect(room.viewFor('friend-id-1').replayStep).toBeNull();
    expect(room.viewFor('friend-id-1').game!.replay).not.toBeNull();
    expect(() => room.showReplay('friend-id-1', 3)).toThrow(/host/);
    room.showReplay('host-id-1', 3);
    expect(room.viewFor('friend-id-1').replayStep).toBe(3);
    expect(room.viewFor('host-id-1').replayStep).toBe(3);
    // Out of range is kept in range; the last step is the same as "as it ended".
    room.showReplay('host-id-1', -5);
    expect(room.viewFor('friend-id-1').replayStep).toBe(0);
    room.showReplay('host-id-1', 9999);
    expect(room.viewFor('friend-id-1').replayStep).toBeNull();
  });

  it("can't be used mid-round, and the next round starts as usual", () => {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    expect(() => room.showReplay('host-id-1', 0)).toThrow(/still going/);

    const done = finishRound();
    done.showReplay('host-id-1', 2);
    if (done.game!.phase === 'roundOver') {
      done.markReady('host-id-1');
      done.markReady('friend-id-1');
      expect(done.game!.phase).toBe('playing');
      expect(done.viewFor('friend-id-1').replayStep).toBeNull();
    }
  });
});

describe('bots talking', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a bot hurries a person who takes most of their turn, once a turn', () => {
    for (let tries = 0; tries < 50; tries++) {
      const room = new Room('ABCD', { playerId: 'host-id-1', name: 'Host' }, { mode: 'block4', timer: 30 }, () => {}, {
        ...timing,
        banterGapMs: 0,
        banterDelayMs: 10,
      });
      room.start('host-id-1');
      // Let the bots play up to the host's turn.
      for (let i = 0; i < 20 && room.game!.current !== 0; i++) vi.advanceTimersByTime(timing.botPlayMs);
      const g = room.game!;
      if (g.current !== 0 || legalMoves(g, 0).length === 0) {
        room.dispose();
        continue;
      }
      const said: [number, string][] = [];
      room.onBotSay = (seat, text) => said.push([seat, text]);
      vi.advanceTimersByTime(17_000);
      expect(said).toEqual([]); // not yet: 60% of 30 seconds is 18
      vi.advanceTimersByTime(1_100);
      expect(said).toHaveLength(1);
      expect(room.seats[said[0]![0]]!.kind).toBe('bot');
      expect(BOT_LINES.slow).toContain(said[0]![1]);
      // Still the same turn: no second nudge, even if the turn's timers are set up again.
      room.setConnected('host-id-1', false);
      room.setConnected('host-id-1', true);
      vi.advanceTimersByTime(5_000);
      expect(said).toHaveLength(1);
      room.dispose();
      return;
    }
    throw new Error('never got a turn with a move to make');
  });
});

describe("watching someone's tiles", () => {
  /** Host and Sam playing (Sam in seat 1, bots in 2 and 3), and Wes watching. */
  function table() {
    const { room } = makeRoom();
    room.join('friend-id-1', 'Sam');
    room.start('host-id-1');
    room.join('watcher-id-1', 'Wes');
    return room;
  }
  const hand = (room: Room, seat: number) => JSON.stringify(room.game!.hands[seat]);

  it('a player is asked; nothing shows until they say yes, then only their tiles', () => {
    const room = table();
    room.askPeek('watcher-id-1', 1);
    expect(room.viewFor('watcher-id-1').peek).toEqual({ seat: 1, asking: true });
    expect(JSON.stringify(room.viewFor('watcher-id-1'))).not.toContain(hand(room, 1));
    // Only Sam is asked: the host sees nothing of it.
    expect(room.viewFor('friend-id-1').peekRequests).toEqual([{ slot: 4, name: 'Wes' }]);
    expect(room.viewFor('host-id-1').peekRequests).toEqual([]);

    room.answerPeek('friend-id-1', 4, true);
    const v = room.viewFor('watcher-id-1');
    expect(v.peek).toEqual({ seat: 1, asking: false });
    expect(v.game).toMatchObject({ spectating: true, you: 1, legalMoves: [], canDraw: false, canPass: false });
    expect(v.game!.hand).toEqual(room.game!.hands[1]);
    // Nobody else's tiles.
    for (const seat of [0, 2, 3]) expect(JSON.stringify(v)).not.toContain(hand(room, seat));
    // Only Sam sees who's watching.
    expect(room.viewFor('friend-id-1').peekers).toEqual([{ slot: 4, name: 'Wes' }]);
    expect(room.viewFor('host-id-1').peekers).toEqual([]);
  });

  it("a no, or no answer in time, and the watcher can't ask that player again straight away", () => {
    const room = table();
    room.askPeek('watcher-id-1', 1);
    room.answerPeek('friend-id-1', 4, false);
    expect(room.viewFor('watcher-id-1').peek).toBeNull();
    expect(() => room.askPeek('watcher-id-1', 1)).toThrow(/said no/);
    vi.advanceTimersByTime(20_001);
    room.askPeek('watcher-id-1', 1);
    // Unanswered: it runs out as a no.
    vi.advanceTimersByTime(15_001);
    expect(room.viewFor('watcher-id-1').peek).toBeNull();
    expect(room.viewFor('friend-id-1').peekRequests).toEqual([]);
    expect(() => room.askPeek('watcher-id-1', 1)).toThrow(/said no/);
  });

  it("a bot's tiles are shown straight away", () => {
    const room = table();
    room.askPeek('watcher-id-1', 2);
    expect(room.viewFor('watcher-id-1').peek).toEqual({ seat: 2, asking: false });
    expect(room.viewFor('watcher-id-1').game!.hand).toEqual(room.game!.hands[2]);
  });

  it('the player can stop it any time, and so can the watcher', () => {
    const room = table();
    room.askPeek('watcher-id-1', 1);
    room.answerPeek('friend-id-1', 4, true);
    room.stopPeek('friend-id-1', 4);
    expect(room.viewFor('watcher-id-1').peek).toBeNull();
    expect(JSON.stringify(room.viewFor('watcher-id-1'))).not.toContain(hand(room, 1));
    expect(room.viewFor('friend-id-1').peekers).toEqual([]);
    expect(() => room.askPeek('watcher-id-1', 1)).toThrow(/said no/);

    room.askPeek('watcher-id-1', 2);
    room.stopPeek('watcher-id-1');
    expect(room.viewFor('watcher-id-1').peek).toBeNull();
  });

  it('it ends when the player gets up (a bot takes the seat) or the watcher sits down', () => {
    const room = table();
    room.askPeek('watcher-id-1', 1);
    room.answerPeek('friend-id-1', 4, true);
    room.watch('friend-id-1'); // Sam gets up: a bot plays his tiles now
    expect(room.watcherOf('watcher-id-1')!.peek).toBeNull();
    expect(room.viewFor('watcher-id-1').game!.hand).toEqual([]);

    room.askPeek('watcher-id-1', 2);
    room.moveSeat('watcher-id-1', 2); // takes over that bot
    expect(room.seatOf('watcher-id-1')).toBe(2);
    expect(room.watchers.find((w) => w.playerId === 'watcher-id-1')).toBeUndefined();
  });

  it("only watchers ask, and only about someone who's there", () => {
    const room = table();
    expect(() => room.askPeek('friend-id-1', 0)).toThrow(/watchers/);
    room.watch('host-id-1'); // seat 0 is a bot now; fine to ask about
    expect(() => room.askPeek('watcher-id-1', 9)).toThrow(/Nobody/);
  });
});
