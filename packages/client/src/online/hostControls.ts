import { MAX_WATCHERS, WATCHER_SLOT_BASE, type RoomView } from '@domino/engine';
import type { HostControls } from '../game/HostMenu';
import type { RoomApi } from '../net/useRoom';

/** The host's mute and remove buttons, sent to the server. */
export function hostControls(room: RoomApi, view: RoomView, onError: (e: string) => void): HostControls {
  const hostMuted = Array.from({ length: WATCHER_SLOT_BASE + MAX_WATCHERS }, () => false);
  for (const s of view.seats) hostMuted[s.seat] = s.hostMuted;
  for (const w of view.watchers) hostMuted[w.slot] = w.hostMuted;
  const run = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    if (!r.ok && r.error) onError(r.error);
  };
  return {
    hostMuted,
    mute: (slot, muted) => void run(room.mute(slot, muted)),
    kick: (slot) => void run(room.kick(slot)),
  };
}
