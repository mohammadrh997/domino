import type { Rng } from './rng';

/** Names the bots go by, so a table of bots feels like a table of friends. */
export const BOT_NAMES = [
  'Lama',
  'Bandar',
  'Faisal',
  'Noura',
  'Saud',
  'Reem',
  'Khalid',
  'Sara',
  'Turki',
  'Hessa',
  'Fahad',
  'Mona',
  'Nasser',
  'Dana',
  'Majed',
  'Latifa',
  'Sultan',
  'Abeer',
  'Yousef',
  'Ghada',
] as const;

/** `count` different bot names, none matching a name already at the table (case ignored). */
export function pickBotNames(count: number, taken: readonly string[] = [], rng: Rng = Math.random): string[] {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  const pool: string[] = BOT_NAMES.filter((n) => !used.has(n.toLowerCase()));
  // Fisher–Yates, then take the first few.
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const names = pool.slice(0, count);
  // Only if the whole list is somehow taken: fall back to numbered names.
  for (let k = names.length; k < count; k++) names.push(`Bot ${k + 1}`);
  return names;
}
