import type { Tile } from './types';

export const MAX_PIP = 6;

export function tile(a: number, b: number): Tile {
  return a <= b ? [a, b] : [b, a];
}

/** All 28 tiles of a double-six set. */
export function createDeck(): Tile[] {
  const deck: Tile[] = [];
  for (let a = 0; a <= MAX_PIP; a++) {
    for (let b = a; b <= MAX_PIP; b++) deck.push([a, b]);
  }
  return deck;
}

export function sameTile(x: Tile, y: Tile): boolean {
  const nx = tile(x[0], x[1]);
  const ny = tile(y[0], y[1]);
  return nx[0] === ny[0] && nx[1] === ny[1];
}

export function tileKey(t: Tile): string {
  const n = tile(t[0], t[1]);
  return `${n[0]}-${n[1]}`;
}

export function isDouble(t: Tile): boolean {
  return t[0] === t[1];
}

export function pips(t: Tile): number {
  return t[0] + t[1];
}

export function handPips(hand: readonly Tile[]): number {
  return hand.reduce((sum, t) => sum + pips(t), 0);
}

export function hasPip(t: Tile, pip: number): boolean {
  return t[0] === pip || t[1] === pip;
}

/** The pip on the other half of the tile from `pip`. */
export function otherPip(t: Tile, pip: number): number {
  return t[0] === pip ? t[1] : t[0];
}
