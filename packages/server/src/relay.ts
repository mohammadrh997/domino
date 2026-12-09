import type { IceServer } from '@domino/engine';

/**
 * Voice relay (TURN) logins from Cloudflare, for phones that can't reach each other directly
 * (some mobile networks and strict Wi-Fi). The phones still try the direct way first: the relay
 * only carries the pairs that need it.
 *
 * Needs CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN. Without them there's no relay and
 * voice works as before.
 */

export interface RelayKeys {
  keyId: string;
  apiToken: string;
}

/** How long one login lasts. A new one is fetched well before it runs out. */
const LOGIN_TTL_S = 24 * 3600;
const REFRESH_AFTER_MS = 12 * 3600_000;
/** After Cloudflare fails, wait this long before asking again. */
const RETRY_AFTER_MS = 60_000;

export function relayKeysFromEnv(env: NodeJS.ProcessEnv = process.env): RelayKeys | null {
  const keyId = env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const apiToken = env.CLOUDFLARE_TURN_API_TOKEN?.trim();
  return keyId && apiToken ? { keyId, apiToken } : null;
}

/** Hands out the relay servers to use, fetching a fresh login when the last one gets old. */
export function makeRelay(keys: RelayKeys | null, fetchFn: typeof fetch = fetch) {
  let servers: IceServer[] = [];
  let fetchedAt = -Infinity;
  let failedAt = -Infinity;
  let pending: Promise<IceServer[]> | null = null;

  async function load(): Promise<IceServer[]> {
    const res = await fetchFn(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keys!.keyId)}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${keys!.apiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: LOGIN_TTL_S }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Cloudflare TURN answered ${res.status}`);
    const body = (await res.json()) as { iceServers?: unknown };
    return cleanServers(body.iceServers);
  }

  return {
    enabled: keys !== null,
    /** The relay servers, or [] when there's no relay (or Cloudflare can't be reached right now). */
    async servers(now = Date.now()): Promise<IceServer[]> {
      if (!keys) return [];
      const fresh = now - fetchedAt < REFRESH_AFTER_MS;
      if (fresh || now - failedAt < RETRY_AFTER_MS) return servers;
      pending ??= load()
        .then((s) => {
          servers = s;
          fetchedAt = now;
          return s;
        })
        .catch((e) => {
          console.warn('Voice relay unavailable:', e instanceof Error ? e.message : e);
          failedAt = now;
          return servers; // an older login may still work
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

/**
 * Keep what the browsers need, and drop the port 53 addresses: browsers refuse that port, and
 * trying it only slows the connection down.
 */
export function cleanServers(raw: unknown): IceServer[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const out: IceServer[] = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const { urls, username, credential } = s as Record<string, unknown>;
    const all = (Array.isArray(urls) ? urls : [urls]).filter((u): u is string => typeof u === 'string');
    const kept = all.filter((u) => !/:53(\?|$)/.test(u));
    if (kept.length === 0) continue;
    out.push({
      urls: kept,
      ...(typeof username === 'string' ? { username } : {}),
      ...(typeof credential === 'string' ? { credential } : {}),
    });
  }
  return out;
}
