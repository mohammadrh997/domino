import { useEffect, useState } from 'react';

/**
 * Light mode: turns off the costly drawing (soft shadows, blur behind the player plates, the
 * wood and felt textures) to see whether that is what makes the game feel slow on a phone.
 * Saved on the device, like the sound setting.
 */
const LITE_KEY = 'domino.lite';

function apply(on: boolean) {
  document.documentElement.classList.toggle('lite', on);
}

let lite = typeof localStorage !== 'undefined' && localStorage.getItem(LITE_KEY) === '1';
if (typeof document !== 'undefined') apply(lite);
const listeners = new Set<(on: boolean) => void>();

export function setLite(on: boolean) {
  lite = on;
  localStorage.setItem(LITE_KEY, on ? '1' : '0');
  apply(on);
  listeners.forEach((fn) => fn(on));
}

export function useLite(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(lite);
  useEffect(() => {
    listeners.add(setOn);
    return () => void listeners.delete(setOn);
  }, []);
  return [on, setLite];
}
