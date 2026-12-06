import { randomInt, shuffle, type Rng } from './rng';
import { createDeck, handPips, hasPip, otherPip, sameTile, tile } from './tiles';
import type {
  Action,
  End,
  GameState,
  Mode,
  ModeConfig,
  Move,
  PlacedTile,
  RoundResult,
  Tile,
} from './types';

export const MODES: Record<Mode, ModeConfig> = {
  draw2: { players: 2, handSize: 8, targetScore: 100, canDraw: true, teams: false },
  block4: { players: 4, handSize: 7, targetScore: 150, canDraw: false, teams: true },
};

const DOUBLE_SIX: Tile = [6, 6];

export class IllegalActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IllegalActionError';
  }
}

/** Side that scores for a player: the player in 2p, the team (0 = seats 0 & 2, 1 = seats 1 & 3) in 4p. */
export function teamOf(state: Pick<GameState, 'config'>, player: number): number {
  return state.config.teams ? player % 2 : player;
}

export function nextPlayer(state: Pick<GameState, 'config'>, player: number): number {
  return (player + 1) % state.config.players;
}

export function openEnds(line: readonly PlacedTile[]): { left: number; right: number } | null {
  if (line.length === 0) return null;
  return { left: line[0]!.left, right: line[line.length - 1]!.right };
}

// ---------------------------------------------------------------------------
// Setting up
// ---------------------------------------------------------------------------

/** Start a new game and deal the first round. */
export function newGame(mode: Mode, rng: Rng = Math.random): GameState {
  const config = MODES[mode];
  const base: GameState = {
    mode,
    config,
    scores: [0, 0],
    round: 0,
    hands: [],
    boneyard: [],
    line: [],
    current: 0,
    mustOpenWith: null,
    lastPlayed: null,
    phase: 'playing',
    roundResult: null,
    missing: [],
    history: [],
    winningTeam: null,
    roundStart: { hands: [], boneyard: [], current: 0, mustOpenWith: null },
    actions: [],
  };
  return dealRound(base, null, rng);
}

/** Deal the next round after a round has finished. The previous round decides who starts. */
export function startNextRound(state: GameState, rng: Rng = Math.random): GameState {
  if (state.phase !== 'roundOver' || !state.roundResult) {
    throw new IllegalActionError('The round is not over');
  }
  return dealRound(state, state.roundResult.nextStarter, rng);
}

function dealRound(prev: GameState, starter: number | null, rng: Rng): GameState {
  const { players, handSize } = prev.config;
  const deck = shuffle(createDeck(), rng);
  const hands: Tile[][] = [];
  for (let p = 0; p < players; p++) hands.push(deck.slice(p * handSize, (p + 1) * handSize));
  const boneyard = deck.slice(players * handSize);

  let current: number;
  let mustOpenWith: Tile | null = null;
  if (starter !== null) {
    // Later rounds: the previous round's winner (or blocker on a tie) starts with any tile.
    current = starter;
  } else if (prev.mode === 'block4') {
    // First 4-player round: whoever holds 6/6 starts, and must play it.
    current = hands.findIndex((h) => h.some((t) => sameTile(t, DOUBLE_SIX)));
    mustOpenWith = DOUBLE_SIX;
  } else {
    // First 2-player round: random starter.
    current = randomInt(rng, players);
  }

  return {
    ...prev,
    round: prev.round + 1,
    hands,
    boneyard,
    line: [],
    current,
    mustOpenWith,
    lastPlayed: null,
    phase: 'playing',
    roundResult: null,
    missing: hands.map(() => []),
    roundStart: { hands: hands.map((h) => h.slice()), boneyard: boneyard.slice(), current, mustOpenWith },
    actions: [],
  };
}

// ---------------------------------------------------------------------------
// What a player may do
// ---------------------------------------------------------------------------

/** Every legal tile placement for `player` right now. Empty if it's not their turn. */
export function legalMoves(state: GameState, player: number): Move[] {
  if (state.phase !== 'playing' || state.current !== player) return [];
  const hand = state.hands[player] ?? [];
  const ends = openEnds(state.line);

  if (!ends) {
    if (state.mustOpenWith) {
      const must = state.mustOpenWith;
      return hand.some((t) => sameTile(t, must)) ? [{ tile: must, end: 'right' }] : [];
    }
    return hand.map((t) => ({ tile: t, end: 'right' as End }));
  }

  const moves: Move[] = [];
  for (const t of hand) {
    if (hasPip(t, ends.left)) moves.push({ tile: t, end: 'left' });
    // When both ends show the same pip, one placement is enough.
    if (hasPip(t, ends.right) && ends.left !== ends.right) moves.push({ tile: t, end: 'right' });
  }
  return moves;
}

export function canDraw(state: GameState, player: number): boolean {
  return (
    state.phase === 'playing' &&
    state.current === player &&
    state.config.canDraw &&
    state.boneyard.length > 0 &&
    legalMoves(state, player).length === 0
  );
}

export function canPass(state: GameState, player: number): boolean {
  return (
    state.phase === 'playing' &&
    state.current === player &&
    legalMoves(state, player).length === 0 &&
    !canDraw(state, player)
  );
}

// ---------------------------------------------------------------------------
// Applying actions
// ---------------------------------------------------------------------------

/** Apply an action and return the new state. Throws IllegalActionError if it breaks a rule. */
export function applyAction(state: GameState, action: Action): GameState {
  if (state.phase !== 'playing') throw new IllegalActionError('The round is not in play');
  if (action.player !== state.current) throw new IllegalActionError('Not your turn');
  const next = applyRule(state, action);
  return { ...next, actions: [...state.actions, action] };
}

function applyRule(state: GameState, action: Action): GameState {
  switch (action.type) {
    case 'play':
      return play(state, action.player, tile(action.tile[0], action.tile[1]), action.end);
    case 'draw':
      return draw(state, action.player);
    case 'pass':
      return pass(state, action.player);
    default:
      throw new IllegalActionError('Unknown move');
  }
}

function play(state: GameState, player: number, t: Tile, end: End): GameState {
  const hand = state.hands[player]!;
  const index = hand.findIndex((h) => sameTile(h, t));
  if (index === -1) throw new IllegalActionError('You do not have that tile');

  const ends = openEnds(state.line);
  let placed: PlacedTile;
  let line: PlacedTile[];

  if (!ends) {
    if (state.mustOpenWith && !sameTile(t, state.mustOpenWith)) {
      throw new IllegalActionError('The first tile must be 6/6');
    }
    placed = { tile: t, left: t[0], right: t[1], player, order: 0 };
    line = [placed];
  } else if (end === 'left') {
    if (!hasPip(t, ends.left)) throw new IllegalActionError('Tile does not match the left end');
    placed = { tile: t, left: otherPip(t, ends.left), right: ends.left, player, order: state.line.length };
    line = [placed, ...state.line];
  } else {
    if (!hasPip(t, ends.right)) throw new IllegalActionError('Tile does not match the right end');
    placed = { tile: t, left: ends.right, right: otherPip(t, ends.right), player, order: state.line.length };
    line = [...state.line, placed];
  }

  const hands = state.hands.map((h, p) => (p === player ? h.filter((_, i) => i !== index) : h));
  const next: GameState = { ...state, hands, line, lastPlayed: player, mustOpenWith: null };

  if (hands[player]!.length === 0) return endRound(next, 'domino', player);
  if (isBlocked(next)) return endRound(next, 'blocked', player);
  return { ...next, current: nextPlayer(state, player) };
}

function draw(state: GameState, player: number): GameState {
  if (!state.config.canDraw) throw new IllegalActionError('No drawing in this mode');
  if (state.boneyard.length === 0) throw new IllegalActionError('The boneyard is empty');
  if (legalMoves(state, player).length > 0) throw new IllegalActionError('You have a playable tile');

  const [drawn, ...boneyard] = state.boneyard;
  const hands = state.hands.map((h, p) => (p === player ? [...h, drawn!] : h));
  // Everyone sees they had nothing for either open end. Once they play the tile that fits, the rest
  // of their hand still has neither number. Earlier draws may have brought those numbers back, so
  // this replaces what was known (a pass only comes once the boneyard is empty, after any draw).
  const ends = openEnds(state.line);
  const missing = state.missing.map((m, p) =>
    p === player && ends ? [...new Set([ends.left, ends.right])].sort() : m,
  );
  // Drawing keeps the turn: the player keeps drawing until they can play.
  const next: GameState = { ...state, hands, boneyard, missing };

  // Drawing the last tile can leave everyone stuck; the last tile played is what blocked it.
  if (isBlocked(next)) return endRound(next, 'blocked', state.lastPlayed ?? player);
  return next;
}

function pass(state: GameState, player: number): GameState {
  if (legalMoves(state, player).length > 0) throw new IllegalActionError('You have a playable tile');
  if (canDraw(state, player)) throw new IllegalActionError('You must draw from the boneyard');
  // Everyone now knows this player has neither open number.
  const ends = openEnds(state.line);
  const missing = state.missing.map((m, p) =>
    p === player && ends ? [...new Set([...m, ends.left, ends.right])].sort() : m,
  );
  return { ...state, missing, current: nextPlayer(state, player) };
}

/** Nobody can move: no tile in any hand fits either end, and nothing left to draw. */
export function isBlocked(state: GameState): boolean {
  const ends = openEnds(state.line);
  if (!ends) return false;
  if (state.config.canDraw && state.boneyard.length > 0) return false;
  return state.hands.every((h) => !h.some((t) => hasPip(t, ends.left) || hasPip(t, ends.right)));
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function endRound(state: GameState, reason: 'domino' | 'blocked', actor: number): GameState {
  const pips = state.hands.map(handPips);
  const players = state.config.players;
  let result: RoundResult;

  if (reason === 'domino') {
    const team = teamOf(state, actor);
    result = {
      reason,
      winner: actor,
      winningTeam: team,
      points: sumPips(state, pips, (p) => teamOf(state, p) !== team),
      pips,
      nextStarter: actor,
      blocker: null,
    };
  } else {
    // Lowest individual hand wins. Partners' hands don't add together.
    const low = Math.min(...pips);
    const lowest = pips.flatMap((v, p) => (v === low ? [p] : []));
    const lowTeams = new Set(lowest.map((p) => teamOf(state, p)));

    if (lowTeams.size > 1) {
      // Tie between opposing sides: nobody scores, the blocker starts next.
      result = {
        reason,
        winner: null,
        winningTeam: null,
        points: 0,
        pips,
        nextStarter: actor,
        blocker: actor,
      };
    } else {
      // If partners tie for lowest, the blocker wins and starts if they're one of them; otherwise the
      // first of them after the blocker (clockwise).
      let winner = lowest[0]!;
      for (let i = 0; i < players; i++) {
        const p = (actor + i) % players;
        if (lowest.includes(p)) {
          winner = p;
          break;
        }
      }
      const team = teamOf(state, winner);
      result = {
        reason,
        winner,
        winningTeam: team,
        points: sumPips(state, pips, (p) => teamOf(state, p) !== team),
        pips,
        nextStarter: winner,
        blocker: actor,
      };
    }
  }

  const scores = state.scores.slice();
  let phase: GameState['phase'] = 'roundOver';
  let winningTeam: number | null = null;
  if (result.winningTeam !== null) {
    scores[result.winningTeam]! += result.points;
    if (scores[result.winningTeam]! >= state.config.targetScore) {
      phase = 'gameOver';
      winningTeam = result.winningTeam;
    }
  }

  const record = {
    round: state.round,
    reason: result.reason,
    winner: result.winner,
    winningTeam: result.winningTeam,
    points: result.points,
  };
  return { ...state, scores, phase, roundResult: result, history: [...state.history, record], winningTeam };
}

function sumPips(state: GameState, pips: number[], include: (p: number) => boolean): number {
  let sum = 0;
  for (let p = 0; p < state.config.players; p++) if (include(p)) sum += pips[p]!;
  return sum;
}

// ---------------------------------------------------------------------------
// Turn timer
// ---------------------------------------------------------------------------

/** The single action taken for the current player when their time runs out. */
export function autoAction(state: GameState, rng: Rng = Math.random): Action {
  const player = state.current;
  const moves = legalMoves(state, player);
  if (moves.length > 0) {
    const m = moves[randomInt(rng, moves.length)]!;
    return { type: 'play', player, tile: m.tile, end: m.end };
  }
  if (canDraw(state, player)) return { type: 'draw', player };
  return { type: 'pass', player };
}

/**
 * Time ran out: finish the current player's turn for them.
 * Draws until a tile fits (Draw mode), then plays a tile; passes if nothing fits. `choose` picks
 * each step (a random valid tile unless given: the game passes a bot's choice).
 */
export function resolveTimeout(
  state: GameState,
  rng: Rng = Math.random,
  choose: (s: GameState) => Action = (s) => autoAction(s, rng),
): GameState {
  const player = state.current;
  let s = state;
  while (s.phase === 'playing' && s.current === player) {
    const action = choose(s);
    s = applyAction(s, action);
    if (action.type !== 'draw') break;
  }
  return s;
}
