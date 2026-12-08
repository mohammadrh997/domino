import { teamOf } from './game';
import type { Rng } from './rng';
import type { Action, GameState } from './types';

/** What the bots say, by moment. */
export const BOT_LINES = {
  /** Someone is taking a long time over their turn. */
  slow: ['ننام ؟', 'فضها عاد', 'يلا عاد', 'ها وين صرت ؟'],
  /** Someone made a bad play, or got stuck. */
  bad: ['لاعب جيس حب', 'لاعب مال لنكات', 'انت زمال ؟', 'شنو هاي ؟'],
  /** Someone made a good play: went out, or left the next player stuck. */
  good: ['لك عااااش', 'لك حلوة ضلعي', 'عاشت ايدك'],
} as const;

/** Every bot line once, in the order above: people can send them too, from the reactions menu. */
export const BOT_PHRASES: readonly string[] = [...new Set(Object.values(BOT_LINES).flat())];

export type BanterKind = keyof typeof BOT_LINES;

/** A moment a bot could comment on: what kind, and which player it's about. */
export interface BanterMoment {
  kind: 'good' | 'bad';
  about: number;
}

/** A bot line: which seat says it, and what. */
export interface BotLine {
  seat: number;
  text: string;
}

/** Shortest gap between two bot lines at one table, so they talk now and then, not all the time. */
export const BANTER_GAP_MS = 20_000;
/** A person still thinking after this share of their turn clock gets hurried along. */
export const SLOW_SHARE = 0.6;
/** With no turn clock: after this long. */
export const SLOW_NO_TIMER_MS = 15_000;

/** When to hurry a player along, from the start of their turn. */
export function slowAfterMs(timerSeconds: number): number {
  return timerSeconds > 0 ? timerSeconds * 1000 * SLOW_SHARE : SLOW_NO_TIMER_MS;
}

/**
 * What just happened that a bot might comment on, after `action` took `before` to `after`:
 * - going out is a good play;
 * - an opponent going out straight after your tile makes your tile a bad play;
 * - having to draw or pass straight after an opponent's tile: they played well, or you're stuck.
 */
export function banterMoments(before: GameState, after: GameState, action: Action): BanterMoment[] {
  if (before.phase !== 'playing') return [];
  const p = action.player;
  const prev = before.actions[before.actions.length - 1];
  const opponentPlayedLast = prev?.type === 'play' && prev.player !== p && teamOf(before, prev.player) !== teamOf(before, p);
  const out: BanterMoment[] = [];
  const r = after.roundResult;
  if (action.type === 'play' && r?.reason === 'domino' && r.winner === p) {
    out.push({ kind: 'good', about: p });
    if (opponentPlayedLast) out.push({ kind: 'bad', about: prev.player });
  }
  if (action.type !== 'play' && opponentPlayedLast) {
    out.push({ kind: 'good', about: prev.player });
    out.push({ kind: 'bad', about: p });
  }
  return out;
}

/** A bot (not `about` itself) to say something; for teasing, someone on the other side if there is one. */
function speaker(state: GameState, bots: readonly boolean[], about: number, preferOpponent: boolean, rng: Rng): number | null {
  const others = bots.map((b, i) => (b && i !== about ? i : -1)).filter((i) => i >= 0);
  if (others.length === 0) return null;
  const opponents = others.filter((i) => teamOf(state, i) !== teamOf(state, about));
  const pool = preferOpponent && opponents.length > 0 ? opponents : others;
  return pool[Math.floor(rng() * pool.length)]!;
}

const pick = <T>(list: readonly T[], rng: Rng): T => list[Math.floor(rng() * list.length)]!;

/** A line of this kind, but not the one said last time if there's another. */
const fresh = (list: readonly string[], last: string | null, rng: Rng): string =>
  pick(list.length > 1 ? list.filter((t) => t !== last) : list, rng);

/**
 * Keeps one table's bot talk: at most one line every `gapMs`, more often about people than about
 * other bots. Online rooms and practice games each keep one.
 */
export class BotBanter {
  private last = -Infinity;
  private lastText: string | null = null;

  constructor(
    private readonly gapMs = BANTER_GAP_MS,
    private readonly rng: Rng = Math.random,
    private readonly now: () => number = Date.now,
  ) {}

  private ready(): boolean {
    return this.now() - this.last >= this.gapMs;
  }

  private said(line: BotLine): BotLine {
    this.last = this.now();
    this.lastText = line.text;
    return line;
  }

  /** A line about the move that took `before` to `after`, or null (nothing worth saying, or too soon). */
  afterAction(before: GameState, after: GameState, action: Action, bots: readonly boolean[]): BotLine | null {
    if (!this.ready()) return null;
    const moments = banterMoments(before, after, action);
    if (moments.length === 0) return null;
    const m = pick(moments, this.rng);
    // People get talked about more than bots do.
    if (this.rng() >= (bots[m.about] ? 0.3 : 0.75)) return null;
    const seat = speaker(after, bots, m.about, m.kind === 'bad', this.rng);
    if (seat === null) return null;
    return this.said({ seat, text: fresh(BOT_LINES[m.kind], this.lastText, this.rng) });
  }

  /** A line hurrying `player` along, or null (no bot to say it, or too soon). */
  slow(state: GameState, player: number, bots: readonly boolean[]): BotLine | null {
    if (!this.ready() || bots[player]) return null;
    const seat = speaker(state, bots, player, true, this.rng);
    if (seat === null) return null;
    return this.said({ seat, text: fresh(BOT_LINES.slow, this.lastText, this.rng) });
  }
}
