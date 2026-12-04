import {
  applyAction,
  BOT_LEVELS,
  botAction,
  canPass,
  cleanName,
  MODES,
  newGame,
  pickBotNames,
  playerView,
  resolveTimeout,
  startNextRound,
  TIMER_CHOICES,
  type Action,
  type BotLevel,
  type GameState,
  type LogLine,
  type Mode,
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
}

export const DEFAULT_TIMING: RoomTiming = {
  botPlayMs: 900,
  botDrawMs: 350,
  disconnectGraceMs: 20_000,
  autoPassMs: 1_100,
  dealMs: 1_000,
};

interface Seat {
  kind: 'human' | 'bot' | 'empty';
  playerId: string | null;
  name: string;
  connected: boolean;
  /** In voice chat (humans only). */
  voice?: SeatVoice | null;
}

/** Voice sessions are numbered across all rooms; only "is it the same one" matters. */
let voiceSessions = 0;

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
  hostId: string;
  seats: Seat[];
  game: GameState | null = null;
  ready = new Set<number>();
  log: LogLine[] = [];
  /** When the current turn's clock runs out (epoch ms), if there is one. */
  turnDeadline: number | null = null;
  lastActivity = Date.now();

  private logId = 1;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(
    readonly code: string,
    host: { playerId: string; name: string },
    settings: { mode: Mode; timer: number; bots?: BotLevel },
    private readonly onChange: (room: Room) => void = () => {},
    private readonly timing: RoomTiming = DEFAULT_TIMING,
  ) {
    this.mode = settings.mode;
    this.timer = validTimer(settings.timer);
    this.bots = validBots(settings.bots, 'hard');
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

  humans(): Seat[] {
    return this.seats.filter((s) => s.kind === 'human');
  }

  /** Take a seat. Rejoining with the same id gets your old seat back. Mid-game you replace a bot. */
  join(playerId: string, name: string): number {
    const existing = this.seatOf(playerId);
    if (existing !== null) {
      const seat = this.seats[existing]!;
      seat.connected = true;
      seat.name = cleanName(name || seat.name);
      this.changed();
      return existing;
    }
    const free = this.seats.findIndex((s) => (this.game ? s.kind === 'bot' : s.kind === 'empty'));
    if (free === -1) throw new RoomError('This room is full');
    this.seats[free] = { kind: 'human', playerId, name: cleanName(name), connected: true };
    if (this.game) {
      this.addLog(`${this.seats[free]!.name} took over a bot's seat`);
      this.schedule(); // it may have been that bot's turn
    }
    this.changed();
    return free;
  }

  leave(playerId: string): void {
    const i = this.seatOf(playerId);
    if (i === null) return;
    const name = this.seats[i]!.name;
    // Mid-game a bot keeps your tiles; in the lobby the seat opens up.
    this.seats[i] = this.game ? { kind: 'bot', playerId: null, name: this.freeBotName(), connected: true } : { ...EMPTY };
    if (this.game) {
      this.addLog(`${name} left; a bot is playing their tiles`);
      this.schedule(); // if it was their turn, the bot plays now
    }
    this.ready.delete(i);
    if (this.hostId === playerId) {
      const next = this.humans()[0];
      if (next?.playerId) this.hostId = next.playerId;
    }
    this.changed();
    this.maybeStartNextRound();
  }

  setConnected(playerId: string, connected: boolean): void {
    const i = this.seatOf(playerId);
    if (i === null) return;
    this.seats[i]!.connected = connected;
    // Their voice connections died with the page; they turn it back on when they're back.
    if (!connected) this.seats[i]!.voice = null;
    this.schedule();
    this.changed();
    if (!connected) this.maybeStartNextRound();
  }

  moveSeat(playerId: string, to: number): void {
    if (this.game) throw new RoomError('The game has started');
    const from = this.seatOf(playerId);
    if (from === null) throw new RoomError('You are not in this room');
    if (to < 0 || to >= this.seats.length) throw new RoomError('No such seat');
    if (this.seats[to]!.kind !== 'empty') throw new RoomError('That seat is taken');
    this.seats[to] = this.seats[from]!;
    this.seats[from] = { ...EMPTY };
    this.renewVoice(this.seats[to]!); // others now reach them at a new seat
    this.changed();
  }

  // -------------------------------------------------------------------------
  // Voice chat (the server only keeps who's in it; voice goes between the players)
  // -------------------------------------------------------------------------

  setVoice(playerId: string, on: boolean, muted: boolean): void {
    const i = this.seatOf(playerId);
    if (i === null) throw new RoomError('You are not seated');
    const seat = this.seats[i]!;
    seat.voice = on ? { muted: !!muted, session: seat.voice?.session ?? ++voiceSessions } : null;
    this.changed();
  }

  /** The player in `seat` if they're in voice session `session` right now. */
  voicePeer(seat: number, session: number): string | null {
    const s = this.seats[seat];
    return s?.kind === 'human' && s.playerId && s.voice?.session === session ? s.playerId : null;
  }

  private renewVoice(seat: Seat) {
    if (seat.voice) seat.voice = { ...seat.voice, session: ++voiceSessions };
  }

  updateSettings(playerId: string, settings: { mode: Mode; timer: number; bots?: BotLevel }): void {
    this.requireHost(playerId);
    if (this.game) throw new RoomError('The game has started');
    if (!(settings.mode in MODES)) throw new RoomError('Unknown game');
    const size = MODES[settings.mode].players;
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
    this.mode = settings.mode;
    this.timer = validTimer(settings.timer);
    this.bots = validBots(settings.bots, this.bots);
    this.changed();
  }

  // -------------------------------------------------------------------------
  // Game flow
  // -------------------------------------------------------------------------

  start(playerId: string): void {
    this.requireHost(playerId);
    if (this.game) throw new RoomError('The game has already started');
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
    this.turnDeadline = null;
    this.ready.clear();
    this.seats = this.seats.map((s) => (s.kind === 'bot' ? { ...EMPTY } : s));
    this.changed();
  }

  act(playerId: string, action: Action): void {
    const seat = this.seatOf(playerId);
    if (seat === null) throw new RoomError('You are not in this room');
    if (!this.game) throw new RoomError('The game has not started');
    if (action.player !== seat) throw new RoomError('That is not your seat');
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
    this.log = [];
    this.addLog(`Game on! ${this.seats[this.game.current]!.name} starts`);
    this.schedule();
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
    this.schedule();
    this.changed();
  }

  private apply(action: Action, auto = false): void {
    const before = this.game!;
    let after: GameState;
    try {
      after = auto ? resolveTimeout(before) : applyAction(before, action);
    } catch (e) {
      throw new RoomError((e as Error).message);
    }
    this.game = after;
    this.describe(before, after, action.player, auto);
    this.schedule();
    this.changed();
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

  /** Set up whatever should happen next on its own: a bot move, or the turn clock. */
  private schedule(): void {
    this.clearTimers();
    this.turnDeadline = null;
    const g = this.game;
    if (this.disposed || !g || g.phase !== 'playing') return;
    const seat = this.seats[g.current]!;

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

    // A human's turn: the turn clock, or (if they've dropped) a grace period.
    const limits: number[] = [];
    if (this.timer > 0) limits.push(this.timer * 1000);
    if (!seat.connected) limits.push(this.timing.disconnectGraceMs);
    if (limits.length === 0) return;
    const ms = Math.min(...limits);
    if (this.timer > 0) this.turnDeadline = Date.now() + this.timer * 1000;
    this.turnTimer = setTimeout(() => {
      const current = this.game;
      if (!current || current.phase !== 'playing') return;
      // `auto` makes apply() run resolveTimeout: draw if needed, then a random valid tile.
      this.safely(() => this.apply({ type: 'pass', player: current.current }, true));
    }, ms);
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
    this.turnTimer = this.botTimer = null;
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  // -------------------------------------------------------------------------
  // What each player sees
  // -------------------------------------------------------------------------

  viewFor(playerId: string): RoomView {
    const you = this.seatOf(playerId);
    const g = this.game;
    return {
      code: this.code,
      mode: this.mode,
      timer: this.timer,
      bots: this.bots,
      phase: g ? 'game' : 'lobby',
      you,
      isHost: this.hostId === playerId,
      seats: this.seats.map((s, i) => ({
        seat: i,
        name: s.kind === 'empty' ? '' : s.name,
        kind: s.kind,
        connected: s.connected,
        isHost: s.kind === 'human' && s.playerId === this.hostId,
        isYou: i === you,
        voice: s.kind === 'human' ? (s.voice ?? null) : null,
      })),
      // Only your own hand goes out: playerView hides everyone else's.
      game: g && you !== null ? playerView(g, you) : null,
      turnRemainingMs: this.turnDeadline ? Math.max(0, this.turnDeadline - Date.now()) : null,
      ready: [...this.ready],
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
    if (!this.disposed) this.onChange(this);
  }
}


/** A known bot level, or `fallback`. */
function validBots(level: unknown, fallback: BotLevel): BotLevel {
  return (BOT_LEVELS as unknown[]).includes(level) ? (level as BotLevel) : fallback;
}

function validTimer(t: number): number {
  return (TIMER_CHOICES as readonly number[]).includes(t) ? t : 30;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
