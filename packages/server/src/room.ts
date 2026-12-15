import {
  applyAction,
  BOT_LEVELS,
  botAction,
  BotBanter,
  slowAfterMs,
  canPass,
  cleanName,
  MAX_WATCHERS,
  MODES,
  newGame,
  REMOVED_ERROR,
  pickBotNames,
  PEEK_ASK_MS,
  peekView,
  playerView,
  resolveTimeout,
  spectatorView,
  startNextRound,
  replayLength,
  TIMER_CHOICES,
  WATCHER_SLOT_BASE,
  type Action,
  type BotLevel,
  type GameState,
  type LogLine,
  type Mode,
  type RoomSummary,
  type RoomView,
  type SeatVoice,
} from '@domino/engine';

export interface RoomTiming {
  botPlayMs: number;
  botDrawMs: number;
  /** How long a disconnected player's turn waits before it's played for them. */
  disconnectGraceMs: number;
  /** A player with nothing to play (and nothing to draw) passes on their own after this. */
  autoPassMs: number;
  /** Extra wait before the first tile of a round, while the deal animation plays. */
  dealMs?: number;
  /** How long the host may be offline before someone who's here becomes host. */
  hostGraceMs?: number;
  /** Shortest gap between two bot lines (see BotBanter). */
  banterGapMs?: number;
  /** A bot's line comes this long after the move it's about. */
  banterDelayMs?: number;
  /**
   * Someone offline this long is taken out of the room: watchers, and players before the game
   * starts (mid-game a bot takes their seat after a few missed turns, then this applies).
   */
  goneAfterMs?: number;
  /** How long a player has to answer a watcher asking to see their tiles (then it's a no). */
  peekAskMs?: number;
  /** After a no (or being stopped), how long before a watcher may ask that player again. */
  peekAgainMs?: number;
}

export const DEFAULT_TIMING: RoomTiming = {
  botPlayMs: 900,
  botDrawMs: 350,
  disconnectGraceMs: 20_000,
  autoPassMs: 1_100,
  dealMs: 1_000,
  hostGraceMs: 30_000,
  goneAfterMs: 120_000,
};

interface Seat {
  kind: 'human' | 'bot' | 'empty';
  playerId: string | null;
  name: string;
  connected: boolean;
  /** In voice chat (humans only). */
  voice?: SeatVoice | null;
}

/** Someone in the room who's watching instead of playing. */
interface Watcher {
  playerId: string;
  name: string;
  connected: boolean;
  /** Fixed while they watch: WATCHER_SLOT_BASE and up. */
  slot: number;
  voice?: SeatVoice | null;
  /**
   * Whose tiles they see (granted), or asked to see. Tied to the player, not just the seat: if
   * that player leaves the seat it ends. A bot's (ownerId null) lasts while a bot is there.
   */
  peek?: { seat: number; ownerId: string | null; granted: boolean } | null;
}

/** Voice sessions are numbered across all rooms; only "is it the same one" matters. */
let voiceSessions = 0;
let listIds = 0;

const EMPTY: Seat = { kind: 'empty', playerId: null, name: '', connected: false };

export class RoomError extends Error {}

/**
 * One private game room. Holds the seats and the game, runs bots and turn clocks,
 * and calls `onChange` whenever anything players can see has changed.
 */
export class Room {
  mode: Mode;
  timer: number;
  /** How well the bots play. Hard unless the host picks otherwise. */
  bots: BotLevel;
  /** Listed on the home page with its code. Private rooms are listed with a lock, and no code. */
  isPublic: boolean;
  readonly listId = ++listIds;
  hostId: string;
  seats: Seat[];
  watchers: Watcher[] = [];
  game: GameState | null = null;
  ready = new Set<number>();
  /** The step the host wound the finished round back to, for that game state only (a new round drops it). */
  private replay: { game: GameState; step: number } | null = null;
  log: LogLine[] = [];
  /** When the current turn's clock runs out (epoch ms), if there is one. */
  turnDeadline: number | null = null;
  /** How long the current turn's clock is in all. */
  turnTotal: number | null = null;
  lastActivity = Date.now();

  private logId = 1;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  /** Running while the host is offline: when it fires, someone who's here takes over. */
  private hostTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** Offline players and watchers, counting down to being taken out (see goneAfterMs). */
  private goneTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Someone was taken out for being offline too long (the server forgets where they were). */
  onGone: (playerId: string) => void = () => {};
  /** Turns in a row each seat let the clock run out on. */
  private strikes = new Map<number, number>();
  /** Players the host muted. Kept by player, so leaving and coming back doesn't undo it. */
  private hostMuted = new Set<string>();
  /** Players the host removed: their page doesn't put them back in on its own. */
  private removed = new Set<string>();
  /** A watcher's unanswered request to see someone's tiles, running out (by watcher). */
  private peekTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** After a no: when that watcher may ask that player again (key: watcher, then player or bot seat). */
  private peekAgainAt = new Map<string, number>();
  /** What the bots say at this table, now and then. */
  private banter: BotBanter;
  private sayTimer: ReturnType<typeof setTimeout> | null = null;
  /** Hurries a slow player along, part way through their turn. */
  private slowTimer: ReturnType<typeof setTimeout> | null = null;
  /** The turn (number of moves so far this round) a slow player was already hurried in. */
  private hurried: number | null = null;
  /** A bot says something to the table (the server passes it on like a reaction). */
  onBotSay: (seat: number, text: string) => void = () => {};
  /** The turn the clock belongs to: when it began, and when its player dropped off (if they did). */
  private clock: { player: number; start: number; offlineSince: number | null } | null = null;

  constructor(
    readonly code: string,
    host: { playerId: string; name: string },
    settings: { mode: Mode; timer: number; bots?: BotLevel; public?: boolean },
    private readonly onChange: (room: Room) => void = () => {},
    private readonly timing: RoomTiming = DEFAULT_TIMING,
  ) {
    this.banter = new BotBanter(timing.banterGapMs);
    this.mode = validMode(settings.mode);
    this.timer = validTimer(settings.timer);
    this.bots = validBots(settings.bots, 'hard');
    this.isPublic = settings.public !== false;
    this.hostId = host.playerId;
    this.seats = Array.from({ length: MODES[this.mode].players }, () => ({ ...EMPTY }));
    this.seats[0] = { kind: 'human', playerId: host.playerId, name: cleanName(host.name), connected: true };
  }

  // -------------------------------------------------------------------------
  // Seats
  // -------------------------------------------------------------------------

  /** A bot name nobody at the table is using. */
  private freeBotName(): string {
    return pickBotNames(1, this.seats.filter((s) => s.kind !== 'empty').map((s) => s.name))[0]!;
  }

  seatOf(playerId: string): number | null {
    const i = this.seats.findIndex((s) => s.kind === 'human' && s.playerId === playerId);
    return i === -1 ? null : i;
  }

  watcherOf(playerId: string): Watcher | null {
    return this.watchers.find((w) => w.playerId === playerId) ?? null;
  }

  humans(): Seat[] {
    return this.seats.filter((s) => s.kind === 'human');
  }

  /** Everyone in the room: players and watchers. */
  members(): { playerId: string; connected: boolean }[] {
    return [
      ...this.humans().map((s) => ({ playerId: s.playerId!, connected: s.connected })),
      ...this.watchers.map((w) => ({ playerId: w.playerId, connected: w.connected })),
    ];
  }

  /**
   * Come into the room. Rejoining with the same id puts you back where you were. Otherwise you
   * get an open seat, or (table full, or a game already running) you watch. Returns your seat,
   * or null when watching.
   */
  join(playerId: string, name: string, rejoin = false): number | null {
    // A page reconnecting by itself doesn't bring back someone the host removed; typing the code does.
    if (this.removed.has(playerId)) {
      if (rejoin) throw new RoomError(REMOVED_ERROR);
      this.removed.delete(playerId);
    }
    const existing = this.seatOf(playerId);
    if (existing !== null) {
      const seat = this.seats[existing]!;
      seat.connected = true;
      seat.name = cleanName(name || seat.name);
      this.stayed(playerId);
      this.changed();
      return existing;
    }
    const watcher = this.watcherOf(playerId);
    if (watcher) {
      watcher.connected = true;
      watcher.name = cleanName(name || watcher.name);
      this.stayed(playerId);
      this.changed();
      return null;
    }
    const free = this.game ? -1 : this.seats.findIndex((s) => s.kind === 'empty');
    if (free !== -1) {
      this.seats[free] = { kind: 'human', playerId, name: cleanName(name), connected: true };
      this.changed();
      return free;
    }
    this.addWatcher({ playerId, name: cleanName(name), connected: true });
    this.changed();
    return null;
  }

  private addWatcher(w: Omit<Watcher, 'slot'>): Watcher {
    if (this.watchers.length >= MAX_WATCHERS) throw new RoomError('This room is full');
    let slot = WATCHER_SLOT_BASE;
    while (this.watchers.some((x) => x.slot === slot)) slot++;
    const watcher = { ...w, slot };
    this.watchers.push(watcher);
    return watcher;
  }

  leave(playerId: string): void {
    this.stayed(playerId);
    const watcher = this.watcherOf(playerId);
    if (watcher) {
      this.watchers = this.watchers.filter((w) => w !== watcher);
      this.passHost(playerId);
      this.changed();
      return;
    }
    const i = this.seatOf(playerId);
    if (i === null) return;
    const name = this.seats[i]!.name;
    this.vacate(i);
    if (this.game) this.addLog(`${name} left; a bot is playing their tiles`);
    this.passHost(playerId);
    this.changed();
    this.maybeStartNextRound();
  }

  /** Mid-game a bot keeps the tiles; in the lobby the seat opens up. */
  private vacate(i: number): void {
    this.seats[i] = this.game ? { kind: 'bot', playerId: null, name: this.freeBotName(), connected: true } : { ...EMPTY };
    this.ready.delete(i);
    this.strikes.delete(i);
    if (this.game) this.schedule(); // if it was their turn, the bot plays now
  }

  /**
   * The host left (or stayed offline too long): someone else takes over. Someone who's here first,
   * at the table before watchers. Returns whether the host changed.
   */
  private passHost(leaving: string): boolean {
    if (this.hostId !== leaving) return false;
    const others = this.members().filter((m) => m.playerId !== leaving);
    const next = (others.find((m) => m.connected) ?? others[0])?.playerId;
    if (!next) return false;
    this.hostId = next;
    this.hostMuted.delete(next); // nobody could unmute the host
    if (this.hostTimer) clearTimeout(this.hostTimer);
    this.hostTimer = null;
    return true;
  }

  /** Keep the host's controls with someone who's here: an offline host hands over after a while. */
  private watchHost(): void {
    const host = this.members().find((m) => m.playerId === this.hostId);
    if (!host || host.connected || this.disposed) {
      if (this.hostTimer) clearTimeout(this.hostTimer);
      this.hostTimer = null;
      return;
    }
    if (this.hostTimer) return; // already counting from when they dropped
    this.hostTimer = setTimeout(
      () =>
        this.safely(() => {
          this.hostTimer = null;
          const now = this.members().find((m) => m.playerId === this.hostId);
          const someoneHere = this.members().some((m) => m.connected && m.playerId !== this.hostId);
          if (!now || now.connected || !someoneHere) return;
          const before = this.hostId;
          if (this.passHost(before)) {
            this.addLog(`${this.nameOf(this.hostId)} is the host now`);
            this.changed();
          }
        }),
      this.timing.hostGraceMs ?? 30_000,
    );
  }

  /** Offline: take them out of the room if they're not back in time. */
  private goingSoon(playerId: string): void {
    this.stayed(playerId);
    const t = setTimeout(
      () =>
        this.safely(() => {
          this.goneTimers.delete(playerId);
          if (this.disposed || this.members().find((m) => m.playerId === playerId)?.connected !== false) return;
          // Mid-game a player's seat waits for the turn clock to hand it to a bot (see botTakesOver).
          if (this.game && this.seatOf(playerId) !== null) return;
          this.leave(playerId);
          this.onGone(playerId);
        }),
      this.timing.goneAfterMs ?? 120_000,
    );
    t.unref?.();
    this.goneTimers.set(playerId, t);
  }

  /** Back (or gone for good some other way): stop counting down. */
  private stayed(playerId: string): void {
    const t = this.goneTimers.get(playerId);
    if (t) clearTimeout(t);
    this.goneTimers.delete(playerId);
  }

  private nameOf(playerId: string): string {
    return this.humans().find((s) => s.playerId === playerId)?.name ?? this.watcherOf(playerId)?.name ?? '';
  }

  setConnected(playerId: string, connected: boolean): void {
    if (connected) this.stayed(playerId);
    else this.goingSoon(playerId);
    const watcher = this.watcherOf(playerId);
    if (watcher) {
      watcher.connected = connected;
      if (!connected) watcher.voice = null;
      this.changed();
      return;
    }
    const i = this.seatOf(playerId);
    if (i === null) return;
    this.seats[i]!.connected = connected;
    // Their voice connections died with the page; they turn it back on when they're back.
    if (!connected) this.seats[i]!.voice = null;
    this.schedule();
    this.changed();
    if (!connected) this.maybeStartNextRound();
  }

  /**
   * Sit in seat `to`: move to another open seat (before the game), or sit down from watching.
   * Mid-game a watcher can only take over a bot's seat.
   */
  moveSeat(playerId: string, to: number): void {
    if (!Number.isInteger(to) || to < 0 || to >= this.seats.length) throw new RoomError('No such seat');
    const target = this.seats[to]!;
    const watcher = this.watcherOf(playerId);
    if (watcher) {
      if (this.game ? target.kind !== 'bot' : target.kind !== 'empty') throw new RoomError('That seat is taken');
      this.watchers = this.watchers.filter((w) => w !== watcher);
      const seat: Seat = {
        kind: 'human',
        playerId,
        name: watcher.name,
        connected: watcher.connected,
        voice: watcher.voice ?? null,
      };
      this.strikes.delete(to);
      this.renewVoice(seat); // others now reach them at a seat
      this.seats[to] = seat;
      if (this.game) {
        this.addLog(`${seat.name} took over a bot's seat`);
        this.schedule(true); // it may have been that bot's turn: a full clock from now
      }
      this.changed();
      return;
    }
    if (this.game) throw new RoomError('The game has started');
    const from = this.seatOf(playerId);
    if (from === null) throw new RoomError('You are not in this room');
    if (target.kind !== 'empty') throw new RoomError('That seat is taken');
    this.seats[to] = this.seats[from]!;
    this.seats[from] = { ...EMPTY };
    this.renewVoice(this.seats[to]!); // others now reach them at a new seat
    this.changed();
  }

  /** Get up from the table and watch. Mid-game a bot takes over your tiles. */
  watch(playerId: string): void {
    const i = this.seatOf(playerId);
    if (i === null) {
      if (this.watcherOf(playerId)) return;
      throw new RoomError('You are not in this room');
    }
    const seat = this.seats[i]!;
    const watcher = this.addWatcher({
      playerId,
      name: seat.name,
      connected: seat.connected,
      voice: seat.voice ?? null,
    });
    this.renewVoice(watcher);
    this.vacate(i);
    if (this.game) this.addLog(`${seat.name} is watching now; a bot is playing their tiles`);
    this.changed();
    this.maybeStartNextRound();
  }

  /**
   * Host: take someone out of the room. Mid-game a bot keeps their tiles. They can come back
   * with the code. Returns their player id.
   */
  kick(hostId: string, slot: number): string {
    this.requireHost(hostId);
    const m = this.memberAt(Number(slot));
    if (!m?.playerId) throw new RoomError('Nobody is there');
    if (m.playerId === hostId) throw new RoomError("You can't remove yourself");
    if (slot >= WATCHER_SLOT_BASE) {
      this.watchers = this.watchers.filter((w) => w !== m);
    } else {
      this.vacate(slot);
      if (this.game) this.addLog(`The host removed ${m.name}; a bot is playing their tiles`);
    }
    this.removed.add(m.playerId);
    this.changed();
    this.maybeStartNextRound();
    return m.playerId;
  }

  /**
   * Host, between rounds: show everyone the round that just ended as it stood after `step` turns,
   * hands face up. Null (or the last step) shows it as it ended.
   */
  showReplay(hostId: string, step: number | null): void {
    this.requireHost(hostId);
    const g = this.game;
    if (!g || g.phase === 'playing') throw new RoomError('The round is still going');
    const last = replayLength(g.actions);
    const n = step === null || !Number.isFinite(step) ? last : Math.max(0, Math.min(last, Math.floor(step)));
    this.replay = n >= last ? null : { game: g, step: n };
    this.changed();
  }

  /** Host: mute someone's voice, or let them talk again (they unmute themselves). */
  hostMute(hostId: string, slot: number, muted: boolean): void {
    this.requireHost(hostId);
    const m = this.memberAt(Number(slot));
    if (!m?.playerId) throw new RoomError('Nobody is there');
    if (m.playerId === hostId) throw new RoomError('Use your own mute button');
    if (muted) this.hostMuted.add(m.playerId);
    else this.hostMuted.delete(m.playerId);
    if (muted && m.voice) m.voice = { ...m.voice, muted: true };
    this.changed();
  }

  /** Offline and out of time again: a bot takes the seat, and they can watch when they're back. */
  private botTakesOver(i: number): void {
    const seat = this.seats[i]!;
    const playerId = seat.playerId!;
    let watching = true;
    try {
      this.addWatcher({ playerId, name: seat.name, connected: false, voice: null });
    } catch {
      watching = false; // no room to watch: they're out
    }
    this.addLog(`${seat.name} is offline; a bot took their seat`);
    this.vacate(i);
    if (watching) this.goingSoon(playerId);
    if (!watching) this.passHost(playerId);
    this.changed();
  }

  // -------------------------------------------------------------------------
  // Watching someone's tiles: a watcher asks, the player says yes or no, and can stop it any time
  // -------------------------------------------------------------------------

  /** Watcher: ask the player in `seat` to let you see their tiles. A bot's you see straight away. */
  askPeek(watcherId: string, seat: number): void {
    const w = this.watcherOf(watcherId);
    if (!w) throw new RoomError('Only watchers can do that');
    if (!this.game) throw new RoomError("The game hasn't started");
    const s = Number.isInteger(seat) ? this.seats[seat] : undefined;
    if (!s || s.kind === 'empty') throw new RoomError('Nobody is there');
    const ownerId = s.kind === 'human' ? s.playerId! : null;
    if (w.peek && w.peek.seat === seat && w.peek.ownerId === ownerId) return; // already asked, or watching
    if (Date.now() < (this.peekAgainAt.get(this.peekKey(w, seat, ownerId)) ?? 0)) {
      throw new RoomError(`${s.name} said no. Ask again in a little while`);
    }
    this.endPeek(w);
    w.peek = { seat, ownerId, granted: ownerId === null };
    if (ownerId !== null) {
      const t = setTimeout(
        () =>
          this.safely(() => {
            this.peekTimers.delete(watcherId);
            if (!this.watchers.includes(w) || !w.peek || w.peek.granted || w.peek.ownerId !== ownerId) return;
            this.declinePeek(w); // no answer: a no
            this.changed();
          }),
        this.timing.peekAskMs ?? PEEK_ASK_MS,
      );
      t.unref?.();
      this.peekTimers.set(watcherId, t);
    }
    this.changed();
  }

  /** Player: answer the watcher in `slot` who asked to see your tiles. */
  answerPeek(playerId: string, slot: number, allow: boolean): void {
    if (this.seatOf(playerId) === null) throw new RoomError("You're not playing");
    const w = this.watchers.find((x) => x.slot === slot && x.peek && !x.peek.granted && x.peek.ownerId === playerId);
    if (!w) return; // they gave up, or it ran out
    this.clearPeekTimer(w);
    if (allow) w.peek!.granted = true;
    else this.declinePeek(w);
    this.changed();
  }

  /** Player: stop the watcher in `slot` seeing your tiles. Watcher: stop watching someone's. */
  stopPeek(playerId: string, slot?: number): void {
    const self = this.watcherOf(playerId);
    if (self) {
      this.endPeek(self);
      this.changed();
      return;
    }
    if (this.seatOf(playerId) === null) throw new RoomError('You are not in this room');
    const w = this.watchers.find((x) => x.slot === slot && x.peek?.ownerId === playerId);
    if (!w) return;
    this.declinePeek(w); // and they can't ask again straight away
    this.changed();
  }

  private peekKey(w: Watcher, seat: number, ownerId: string | null): string {
    return `${w.playerId}:${ownerId ?? `bot${seat}`}`;
  }

  private declinePeek(w: Watcher): void {
    if (w.peek) this.peekAgainAt.set(this.peekKey(w, w.peek.seat, w.peek.ownerId), Date.now() + (this.timing.peekAgainMs ?? 20_000));
    this.endPeek(w);
  }

  private endPeek(w: Watcher): void {
    this.clearPeekTimer(w);
    w.peek = null;
  }

  private clearPeekTimer(w: Watcher): void {
    const t = this.peekTimers.get(w.playerId);
    if (t) clearTimeout(t);
    this.peekTimers.delete(w.playerId);
  }

  /**
   * Ends what no longer holds: the player left that seat (a bot took it, someone else sat down),
   * or the watcher sat down or left. Run on every change.
   */
  private tidyPeeks(): void {
    for (const w of this.watchers) {
      if (!w.peek) continue;
      const s = this.seats[w.peek.seat];
      const holds = w.peek.ownerId ? s?.kind === 'human' && s.playerId === w.peek.ownerId : s?.kind === 'bot';
      if (!holds || (!w.peek.granted && !this.game)) this.endPeek(w);
    }
    for (const [id, t] of this.peekTimers) {
      if (!this.watcherOf(id)?.peek) {
        clearTimeout(t);
        this.peekTimers.delete(id);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Voice chat (the server only keeps who's in it; voice goes between the players)
  // -------------------------------------------------------------------------

  /** A player's seat, or a watcher's slot. */
  slotOf(playerId: string): number | null {
    return this.seatOf(playerId) ?? this.watcherOf(playerId)?.slot ?? null;
  }

  private memberAt(slot: number): Seat | Watcher | null {
    if (slot < WATCHER_SLOT_BASE) {
      const s = this.seats[slot];
      return s?.kind === 'human' ? s : null;
    }
    return this.watchers.find((w) => w.slot === slot) ?? null;
  }

  setVoice(playerId: string, on: boolean, muted: boolean): void {
    const slot = this.slotOf(playerId);
    const m = slot === null ? null : this.memberAt(slot);
    if (!m) throw new RoomError('You are not in this room');
    m.voice = on ? { muted: !!muted || this.hostMuted.has(m.playerId!), session: m.voice?.session ?? ++voiceSessions } : null;
    this.changed();
  }

  /** Your voice chat, if you're in it. */
  voiceOf(playerId: string): SeatVoice | null {
    const slot = this.slotOf(playerId);
    return (slot === null ? null : this.memberAt(slot)?.voice) ?? null;
  }

  /** The player at `slot` if they're in voice session `session` right now. */
  voicePeer(slot: number, session: number): string | null {
    const m = this.memberAt(slot);
    return m?.playerId && m.voice?.session === session ? m.playerId : null;
  }

  private renewVoice(m: Seat | Watcher) {
    if (m.voice) m.voice = { ...m.voice, session: ++voiceSessions };
  }

  updateSettings(playerId: string, settings: { mode: Mode; timer: number; bots?: BotLevel }): void {
    this.requireHost(playerId);
    if (this.game) throw new RoomError('The game has started');
    const mode = validMode(settings?.mode);
    const size = MODES[mode].players;
    const humans = this.humans();
    if (humans.length > size) throw new RoomError(`There are ${humans.length} players; ${size}-player games need fewer`);
    if (size !== this.seats.length) {
      // Keep everyone's seat where possible, then pack the rest into free seats.
      const next: Seat[] = Array.from({ length: size }, () => ({ ...EMPTY }));
      const leftovers: Seat[] = [];
      this.seats.forEach((s, i) => {
        if (s.kind !== 'human') return;
        if (i < size) next[i] = s;
        else leftovers.push(s);
      });
      for (const s of leftovers) {
        next[next.findIndex((n) => n.kind === 'empty')] = s;
        this.renewVoice(s);
      }
      this.seats = next;
    }
    this.mode = mode;
    this.timer = validTimer(settings?.timer);
    this.bots = validBots(settings?.bots, this.bots);
    this.changed();
  }

  /** Host: list the room with its code, or keep it to people who have the code. Fine mid-game too. */
  setPublic(playerId: string, on: boolean): void {
    this.requireHost(playerId);
    if (this.isPublic === on) return;
    this.isPublic = on;
    this.changed();
  }

  // -------------------------------------------------------------------------
  // Game flow
  // -------------------------------------------------------------------------

  start(playerId: string): void {
    this.requireHost(playerId);
    if (this.game) throw new RoomError('The game has already started');
    if (this.humans().length === 0) throw new RoomError('Somebody has to sit at the table first');
    for (const [i, s] of this.seats.entries()) {
      if (s.kind === 'empty') this.seats[i] = { kind: 'bot', playerId: null, name: this.freeBotName(), connected: true };
    }
    this.beginGame();
  }

  /** Host: start a fresh game with the same seats after one ends. */
  playAgain(playerId: string): void {
    this.requireHost(playerId);
    if (!this.game || this.game.phase !== 'gameOver') throw new RoomError('The game is not over');
    this.beginGame();
  }

  /** Host: go back to the room screen (bots leave their seats). */
  backToLobby(playerId: string): void {
    this.requireHost(playerId);
    this.clearTimers();
    this.game = null;
    this.turnDeadline = this.turnTotal = null;
    this.ready.clear();
    this.seats = this.seats.map((s) => (s.kind === 'bot' ? { ...EMPTY } : s));
    // Back in the room screen, anyone still offline is counted down like everyone else.
    for (const s of this.humans()) if (!s.connected) this.goingSoon(s.playerId!);
    this.changed();
  }

  /** A move from a player's page. It's rebuilt from the known fields, so nothing else gets stored or sent on. */
  act(playerId: string, raw: unknown): void {
    const seat = this.seatOf(playerId);
    if (seat === null) throw new RoomError('You are not in this room');
    if (!this.game) throw new RoomError('The game has not started');
    const action = cleanAction(raw);
    if (action.player !== seat) throw new RoomError('That is not your seat');
    this.strikes.delete(seat); // they're here and playing: a normal clock again
    this.apply(action);
  }

  /**
   * "Next round" or "Rematch" pressed. The next round (or a fresh game, after the last round)
   * starts when every connected player is ready.
   */
  markReady(playerId: string): void {
    const seat = this.seatOf(playerId);
    if (seat === null || !this.game || this.game.phase === 'playing') return;
    this.ready.add(seat);
    this.changed();
    this.maybeStartNextRound();
  }

  private beginGame(): void {
    this.clearTimers();
    this.game = newGame(this.mode);
    this.ready.clear();
    this.strikes.clear();
    this.log = [];
    this.addLog(`Game on! ${this.seats[this.game.current]!.name} starts`);
    this.schedule(true);
    this.changed();
  }

  private maybeStartNextRound(): void {
    if (!this.game || this.game.phase === 'playing') return;
    const waiting = this.seats.some((s, i) => s.kind === 'human' && s.connected && !this.ready.has(i));
    const anyoneHere = this.seats.some((s) => s.kind === 'human' && s.connected);
    if (waiting || !anyoneHere) return;
    if (this.game.phase === 'gameOver') {
      // Everyone voted for a rematch.
      this.beginGame();
      return;
    }
    this.game = startNextRound(this.game);
    this.ready.clear();
    this.addLog(`Round ${this.game.round}: ${this.seats[this.game.current]!.name} starts`);
    this.schedule(true);
    this.changed();
  }

  private apply(action: Action, auto = false): void {
    const before = this.game!;
    let after: GameState;
    try {
      // Out of time: play for them as a sensible player would (not a random tile that might
      // leave their partner stuck).
      after = auto ? resolveTimeout(before, Math.random, (s) => botAction(s, Math.random, 'normal')) : applyAction(before, action);
    } catch (e) {
      throw new RoomError((e as Error).message);
    }
    this.game = after;
    this.describe(before, after, action.player, auto);
    if (!auto) this.botComment(this.banter.afterAction(before, after, action, this.seats.map((s) => s.kind === 'bot')));
    this.schedule(true);
    this.changed();
  }

  /** A bot's line, a moment after what it's about. */
  private botComment(line: { seat: number; text: string } | null): void {
    if (!line) return;
    if (this.sayTimer) clearTimeout(this.sayTimer);
    this.sayTimer = setTimeout(() => {
      this.sayTimer = null;
      if (!this.disposed && this.seats[line.seat]?.kind === 'bot') this.onBotSay(line.seat, line.text);
    }, this.timing.banterDelayMs ?? 700);
  }

  private describe(before: GameState, after: GameState, player: number, auto: boolean): void {
    const who = this.seats[player]!.name;
    const played = after.line.find((t) => t.order === before.line.length);
    const drew = before.boneyard.length - after.boneyard.length;
    const parts: string[] = [];
    if (drew > 0) parts.push(`drew ${drew === 1 ? 'a tile' : `${drew} tiles`}`);
    if (played) parts.push(`played ${played.tile[0]}|${played.tile[1]}`);
    if (!played && !drew) parts.push('passed');
    const text = `${who} ${parts.join(' and ')}`;
    // Merge a run of single draws into one line.
    const last = this.log[this.log.length - 1];
    const m = last && !auto && drew === 1 && !played ? last.text.match(new RegExp(`^${escape(who)} drew (a tile|(\\d+) tiles)$`)) : null;
    if (m && last) {
      const n = (m[2] ? Number(m[2]) : 1) + 1;
      last.text = `${who} drew ${n} tiles`;
      last.id = this.logId++;
    } else {
      this.addLog(auto ? `⏱ ${text} (time's up)` : text);
    }
    if (after.phase !== 'playing' && after.roundResult) {
      const r = after.roundResult;
      if (r.winningTeam === null) this.addLog('Blocked, and it is a tie: no points');
      else this.addLog(`${this.seats[r.winner!]!.name} wins the round: +${r.points}`);
    }
  }

  // -------------------------------------------------------------------------
  // Bots and clocks
  // -------------------------------------------------------------------------

  /**
   * Set up whatever should happen next on its own: a bot move, or the turn clock.
   * `newTurn` after a move or a deal. Otherwise (someone dropped off, came back, changed seat)
   * the turn's clock carries on where it was: refreshing the page never buys more time.
   */
  private schedule(newTurn = false): void {
    this.clearTimers();
    this.turnDeadline = this.turnTotal = null;
    const g = this.game;
    if (this.disposed || !g || g.phase !== 'playing') {
      this.clock = null;
      return;
    }
    const seat = this.seats[g.current]!;
    const now = Date.now();
    if (newTurn || this.clock?.player !== g.current || seat.kind !== 'human') {
      this.clock = { player: g.current, start: now, offlineSince: null };
    }
    const clock = this.clock!;
    if (seat.kind === 'human') clock.offlineSince = seat.connected ? null : (clock.offlineSince ?? now);

    if (seat.kind === 'bot') {
      const action = botAction(g, Math.random, this.bots);
      this.botTimer = setTimeout(
        () => this.safely(() => this.apply(action)),
        (action.type === 'draw' ? this.timing.botDrawMs : this.timing.botPlayMs) +
          (g.line.length === 0 ? (this.timing.dealMs ?? 0) : 0),
      );
      return;
    }

    // Nothing to play and nothing to draw: pass for them after a moment.
    if (canPass(g, g.current)) {
      const player = g.current;
      this.botTimer = setTimeout(() => this.safely(() => this.apply({ type: 'pass', player })), this.timing.autoPassMs);
      return;
    }

    // A human's turn: the turn clock from the start of the turn, or (if they've dropped) a grace
    // period from when they dropped, whichever ends first. Ran out of time twice in a row: half of it.
    // Still thinking well into the turn: a bot hurries them along (once a turn, and only if they're here).
    const turn = g.actions.length;
    if (seat.connected && this.hurried !== turn) {
      const player = g.current;
      this.slowTimer = setTimeout(
        () =>
          this.safely(() => {
            const g2 = this.game;
            if (!g2 || g2.phase !== 'playing' || g2.current !== player || g2.actions.length !== turn) return;
            this.hurried = turn;
            this.botComment(this.banter.slow(g2, player, this.seats.map((s) => s.kind === 'bot')));
          }),
        Math.max(0, clock.start + slowAfterMs(this.timer) - now),
      );
    }

    const factor = (this.strikes.get(g.current) ?? 0) >= 2 ? 0.5 : 1;
    const limits: { start: number; ms: number }[] = [];
    if (this.timer > 0) limits.push({ start: clock.start, ms: Math.round(this.timer * 1000 * factor) });
    if (clock.offlineSince !== null) limits.push({ start: clock.offlineSince, ms: Math.round(this.timing.disconnectGraceMs * factor) });
    if (limits.length === 0) return;
    const first = limits.reduce((a, b) => (b.start + b.ms < a.start + a.ms ? b : a));
    this.turnDeadline = first.start + first.ms;
    this.turnTotal = first.ms;
    const player = g.current;
    this.turnTimer = setTimeout(() => this.safely(() => this.timeUp(player)), Math.max(0, this.turnDeadline - now));
  }

  /** A turn clock ran out: play for them, or after the third time offline, hand the seat to a bot. */
  private timeUp(player: number): void {
    const g = this.game;
    if (!g || g.phase !== 'playing' || g.current !== player) return;
    const strikes = (this.strikes.get(player) ?? 0) + 1;
    this.strikes.set(player, strikes);
    const seat = this.seats[player]!;
    if (strikes >= 3 && seat.kind === 'human' && !seat.connected) {
      this.botTakesOver(player);
      return;
    }
    // `auto` makes apply() run resolveTimeout: draw if needed, then the tile a Normal bot would play.
    this.apply({ type: 'pass', player }, true);
  }

  /** Timer callbacks must never throw: that would take the whole server down. */
  private safely(fn: () => void): void {
    try {
      fn();
    } catch (e) {
      console.error(`[room ${this.code}]`, e);
    }
  }

  private clearTimers(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.botTimer) clearTimeout(this.botTimer);
    if (this.slowTimer) clearTimeout(this.slowTimer);
    this.turnTimer = this.botTimer = this.slowTimer = null;
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
    if (this.hostTimer) clearTimeout(this.hostTimer);
    if (this.sayTimer) clearTimeout(this.sayTimer);
    this.hostTimer = this.sayTimer = null;
    for (const t of this.goneTimers.values()) clearTimeout(t);
    this.goneTimers.clear();
    for (const t of this.peekTimers.values()) clearTimeout(t);
    this.peekTimers.clear();
  }

  // -------------------------------------------------------------------------
  // What each player sees
  // -------------------------------------------------------------------------

  /** The room as the home page lists it. */
  summary(): RoomSummary {
    return {
      id: this.listId,
      code: this.isPublic ? this.code : null,
      public: this.isPublic,
      host: this.nameOf(this.hostId),
      mode: this.mode,
      timer: this.timer,
      players: this.humans().length,
      table: this.seats.map((s) => (s.kind === 'empty' ? null : { name: s.name, bot: s.kind === 'bot' })),
      seats: this.seats.length,
      watchers: this.watchers.length,
      phase: this.game ? 'game' : 'lobby',
    };
  }

  viewFor(playerId: string): RoomView {
    const you = this.seatOf(playerId);
    const watcher = you === null ? this.watcherOf(playerId) : null;
    const watching = watcher !== null;
    const g = this.game;
    const asked = (granted: boolean) =>
      you === null
        ? []
        : this.watchers
            .filter((w) => w.peek && w.peek.ownerId === playerId && w.peek.granted === granted)
            .map((w) => ({ slot: w.slot, name: w.name }));
    const peekSeat = watcher?.peek?.granted ? watcher.peek.seat : null;
    return {
      code: this.code,
      mode: this.mode,
      timer: this.timer,
      bots: this.bots,
      public: this.isPublic,
      phase: g ? 'game' : 'lobby',
      you,
      watching,
      peek: watcher?.peek ? { seat: watcher.peek.seat, asking: !watcher.peek.granted } : null,
      peekRequests: asked(false),
      peekers: asked(true),
      isHost: this.hostId === playerId,
      seats: this.seats.map((s, i) => ({
        seat: i,
        name: s.kind === 'empty' ? '' : s.name,
        kind: s.kind,
        connected: s.connected,
        isHost: s.kind === 'human' && s.playerId === this.hostId,
        isYou: i === you,
        voice: s.kind === 'human' ? (s.voice ?? null) : null,
        hostMuted: s.kind === 'human' && this.hostMuted.has(s.playerId!),
      })),
      watchers: this.watchers.map((w) => ({
        slot: w.slot,
        name: w.name,
        connected: w.connected,
        isHost: w.playerId === this.hostId,
        isYou: w.playerId === playerId,
        voice: w.voice ?? null,
        hostMuted: this.hostMuted.has(w.playerId),
      })),
      // Only your own hand goes out: playerView hides everyone else's. Watchers see no hands, but
      // the one player who let them see theirs.
      game: !g
        ? null
        : you !== null
          ? playerView(g, you)
          : peekSeat !== null
            ? peekView(g, peekSeat)
            : watching
              ? spectatorView(g)
              : null,
      turnRemainingMs: this.turnDeadline ? Math.max(0, this.turnDeadline - Date.now()) : null,
      turnTotalMs: this.turnDeadline ? this.turnTotal : null,
      ready: [...this.ready],
      replayStep: g && this.replay?.game === g ? this.replay.step : null,
      log: this.log.slice(-6),
    };
  }

  private requireHost(playerId: string): void {
    if (this.hostId !== playerId) throw new RoomError('Only the host can do that');
  }

  private addLog(text: string): void {
    this.log.push({ id: this.logId++, text });
    if (this.log.length > 50) this.log.splice(0, this.log.length - 50);
  }

  private changed(): void {
    this.lastActivity = Date.now();
    this.tidyPeeks();
    this.watchHost();
    if (!this.disposed) this.onChange(this);
  }
}


/** A move as a page sent it, checked field by field and copied into a fresh object. */
function cleanAction(raw: unknown): Action {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const player = Number(a.player);
  if (!Number.isInteger(player)) throw new RoomError('Unknown move');
  if (a.type === 'draw' || a.type === 'pass') return { type: a.type, player };
  if (a.type !== 'play') throw new RoomError('Unknown move');
  const t = Array.isArray(a.tile) ? a.tile : [];
  const pip = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 6 ? (v as number) : null);
  const x = pip(t[0]);
  const y = pip(t[1]);
  if (t.length !== 2 || x === null || y === null) throw new RoomError('Unknown tile');
  if (a.end !== 'left' && a.end !== 'right') throw new RoomError('Unknown end');
  return { type: 'play', player, tile: [x, y], end: a.end };
}

/** One of the games we have. Only the table's own keys count (not "toString" and the like). */
function validMode(mode: unknown): Mode {
  if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) throw new RoomError('Unknown game');
  return mode as Mode;
}

/** A known bot level, or `fallback`. */
function validBots(level: unknown, fallback: BotLevel): BotLevel {
  return (BOT_LEVELS as unknown[]).includes(level) ? (level as BotLevel) : fallback;
}

function validTimer(t: unknown): number {
  return (TIMER_CHOICES as readonly unknown[]).includes(t) ? (t as number) : 30;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
