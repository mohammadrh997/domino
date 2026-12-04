import { useEffect, useRef, useState } from 'react';
import { MicIcon } from './VoiceButtons';

/** What the host can do to someone else in the room (online only). */
export interface HostControls {
  /** By seat, then watchers by slot: the host has muted them. */
  hostMuted: boolean[];
  mute(slot: number, muted: boolean): void;
  kick(slot: number): void;
}

/** A small ⋯ next to someone's name, for the host: mute their mic, or take them out of the room. */
export function HostMenu({ host, slot, name }: { host: HostControls; slot: number; name: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const muted = !!host.hostMuted[slot];

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <span className="host-menu" ref={box}>
      <button
        className={`host-menu-btn ${muted ? 'host-muted' : ''}`}
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Host options for ${name}`}
        title={muted ? `${name} is muted by you` : `Host options for ${name}`}
      >
        {muted ? <MicIcon off /> : '⋯'}
      </button>
      {open && (
        <span className="host-menu-list" role="menu">
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              host.mute(slot, !muted);
            }}
          >
            <MicIcon off={!muted} /> {muted ? `Let ${name} talk` : `Mute ${name}`}
          </button>
          <button
            role="menuitem"
            className="danger"
            onClick={() => {
              setOpen(false);
              if (confirm(`Remove ${name} from the room? They can come back with the code.`)) host.kick(slot);
            }}
          >
            <RemoveIcon /> Remove from room
          </button>
        </span>
      )}
    </span>
  );
}

function RemoveIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="10" cy="8" r="4" />
      <path d="M3 20c0-3.5 3-6 7-6s7 2.5 7 6M16 4l5 5M21 4l-5 5" />
    </svg>
  );
}
