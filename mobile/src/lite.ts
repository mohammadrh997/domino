import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Lite mode (the website's ⚡ button): no wood or felt pictures and no soft shadows, to see whether
 * that is what makes the game feel slow on a phone. Saved on the phone, like the sound setting.
 */
const LITE_KEY = 'domino.lite';

let lite = false;
const listeners = new Set<() => void>();

void AsyncStorage.getItem(LITE_KEY).then((v) => {
  if (v === '1' && !lite) setLite(true);
});

export function setLite(on: boolean): void {
  lite = on;
  void AsyncStorage.setItem(LITE_KEY, on ? '1' : '0');
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useLite(): boolean {
  return useSyncExternalStore(subscribe, () => lite);
}
