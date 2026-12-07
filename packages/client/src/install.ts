import { useEffect, useState } from 'react';

/** Chrome's install prompt event (not in the standard DOM types). */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// The browser offers the prompt once, often before React has drawn anything, so catch it at load.
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep it for our own button instead of the browser's mini bar
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

/** Already running as the installed app (home-screen icon). */
export function isInstalled(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    // Full screen counts only when the app opened that way, not a tab the game put in full screen.
    (window.matchMedia('(display-mode: fullscreen)').matches && !document.fullscreenElement) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone and iPad: no install prompt there, only Share → Add to Home Screen. */
function isApple(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export type InstallOption =
  | { kind: 'none' }
  | { kind: 'prompt'; install: () => Promise<void> }
  | { kind: 'ios' };

/** How this browser can install the game, if at all. */
export function useInstall(): InstallOption {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);

  if (isInstalled()) return { kind: 'none' };
  if (deferred) {
    const e = deferred;
    return {
      kind: 'prompt',
      install: async () => {
        await e.prompt();
        await e.userChoice;
        deferred = null; // a prompt can only be shown once
        notify();
      },
    };
  }
  if (isApple()) return { kind: 'ios' };
  return { kind: 'none' };
}
