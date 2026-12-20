import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { normalizeCode } from '@domino/engine';

/**
 * The room code in an invite link: the website's own link (https://…/?room=ABCD), which opens the
 * app once Android is told to open the site's links in it, or the app's own domino://room/ABCD.
 */
export function codeFromLink(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(/[?&]room=([^&#]+)/i) ?? url.match(/^domino:\/\/(?:room\/)?([a-z0-9]+)/i);
  if (!m) return null;
  return normalizeCode(decodeURIComponent(m[1]!)) || null;
}

/** The code of the invite link that opened the app (or that it was sent to since), until it's used. */
export function useInviteCode(): [string | null, () => void] {
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void Linking.getInitialURL().then((url) => {
      const c = codeFromLink(url);
      if (live && c) setCode(c);
    });
    const sub = Linking.addEventListener('url', ({ url }) => {
      const c = codeFromLink(url);
      if (c) setCode(c);
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return [code, () => setCode(null)];
}
