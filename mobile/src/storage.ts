import AsyncStorage from '@react-native-async-storage/async-storage';
import type { BotLevel, Mode } from '@domino/engine';

/** The game server everyone plays on. It can be changed in the app's settings (your own server). */
export const DEFAULT_SERVER = 'https://domino-p60p.onrender.com';

const ID_KEY = 'domino.playerId';
const SERVER_KEY = 'domino.server';
const SETTINGS_KEY = 'domino.settings';
const MUTED_KEY = 'domino.muted';

export interface Settings {
  name: string;
  mode: Mode;
  timer: number;
  /** How well the bots play in practice games. */
  bots: BotLevel;
}

/** A random id this phone keeps, so closing the app and coming back puts you back in your seat. */
export async function loadPlayerId(): Promise<string> {
  let id = await AsyncStorage.getItem(ID_KEY);
  if (!id) {
    const hex = '0123456789abcdef';
    id = Array.from({ length: 32 }, () => hex[Math.floor(Math.random() * 16)]).join('');
    await AsyncStorage.setItem(ID_KEY, id);
  }
  return id;
}

export async function loadServer(): Promise<string> {
  return (await AsyncStorage.getItem(SERVER_KEY)) || DEFAULT_SERVER;
}

export async function saveServer(url: string): Promise<void> {
  if (url === DEFAULT_SERVER) await AsyncStorage.removeItem(SERVER_KEY);
  else await AsyncStorage.setItem(SERVER_KEY, url);
}

/** "myserver.com:3001" → "http://myserver.com:3001"; trailing slashes dropped. */
export function cleanServer(input: string): string {
  let s = input.trim().replace(/\/+$/, '');
  if (!s) return DEFAULT_SERVER;
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s;
}

export async function loadSettings(): Promise<Settings> {
  try {
    const s = JSON.parse((await AsyncStorage.getItem(SETTINGS_KEY)) ?? '');
    if (s && (s.mode === 'draw2' || s.mode === 'block4')) return { name: '', timer: 30, bots: 'normal', ...s };
  } catch {
    /* first time */
  }
  return { name: '', mode: 'block4', timer: 30, bots: 'normal' };
}

export function saveSettings(s: Settings): void {
  void AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export async function loadMuted(): Promise<boolean> {
  return (await AsyncStorage.getItem(MUTED_KEY)) === '1';
}

export function saveMuted(m: boolean): void {
  void AsyncStorage.setItem(MUTED_KEY, m ? '1' : '0');
}
