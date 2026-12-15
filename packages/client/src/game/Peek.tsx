import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PEEK_ASK_MS } from '@domino/engine';
import type { PeekUi } from './controller';

/** Closes a small menu on a tap outside it, or Escape. */
function useCloseOutside(open: boolean, setOpen: (o: boolean) => void) {
  const box = useRef<HTMLSpanElement>(null);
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
  }, [open, setOpen]);
  return box;
}

/** Watching: a small eye on a player's plate, to ask to see their tiles (a bot's: straight away). */
export function PeekMenu({ name, bot, onAsk }: { name: string; bot: boolean; onAsk: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useCloseOutside(open, setOpen);
  return (
    <span className="host-menu peek-menu" ref={box}>
      <button
        className="host-menu-btn peek-menu-btn"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Watch ${name}'s tiles`}
        title={`Watch ${name}'s tiles`}
      >
        <EyeIcon />
      </button>
      {open && (
        <span className="host-menu-list" role="menu">
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onAsk();
            }}
          >
            <EyeIcon /> {bot ? `Watch ${name}'s tiles` : `Ask to watch ${name}'s tiles`}
          </button>
        </span>
      )}
    </span>
  );
}

/** Playing: a watcher asks to see your tiles. Runs out (as a no) with the server's clock. */
export function PeekAsk({ peek }: { peek: PeekUi }) {
  const ask = peek.requests[0];
  if (!ask) return null;
  return (
    <div className="peek-ask" role="alertdialog" aria-label={`${ask.name} wants to watch your tiles`}>
      <div className="peek-ask-text">
        <EyeIcon /> <b>{ask.name}</b> wants to watch your tiles
      </div>
      <div className="peek-ask-actions">
        <button className="btn btn-small btn-primary" onClick={() => peek.answer(ask.slot, true)}>
          Allow
        </button>
        <button className="btn btn-small" onClick={() => peek.answer(ask.slot, false)}>
          No
        </button>
      </div>
      <div className="peek-ask-clock" key={ask.slot} style={{ animationDuration: `${PEEK_ASK_MS}ms` }} />
    </div>
  );
}

/** Playing: who's watching your tiles (only you see this), each with a Stop. */
export function PeekEye({ peek }: { peek: PeekUi }) {
  const [open, setOpen] = useState(false);
  const box = useCloseOutside(open, setOpen);
  const list = peek.watchers;
  useEffect(() => {
    if (list.length === 0) setOpen(false);
  }, [list.length]);
  if (list.length === 0) return null;
  return (
    <span className="peek-eye" ref={box}>
      <button
        className="peek-eye-btn"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Watching your tiles: ${list.map((w) => w.name).join(', ')}`}
        title="Watching your tiles"
      >
        <EyeIcon /> {list.length === 1 ? list[0]!.name : list.length}
      </button>
      {open && (
        <span className="host-menu-list peek-eye-list" role="menu">
          <span className="peek-eye-head">Watching your tiles</span>
          {list.map((w) => (
            <button key={w.slot} role="menuitem" className="danger" onClick={() => peek.stop(w.slot)}>
              {w.name} <span className="peek-eye-stop">Stop</span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * Watching: what's going on with the tiles you see or asked to see, and a short note when that
 * ends (a no, or they stopped sharing).
 */
export function PeekStatus({ peek, names }: { peek: PeekUi; names: string[] }): ReactNode {
  const [note, setNote] = useState<string | null>(null);
  const was = useRef(peek.mine);
  const stoppedByMe = useRef(false);
  useEffect(() => {
    const before = was.current;
    was.current = peek.mine;
    if (!before || peek.mine) return;
    const name = names[before.seat] ?? '';
    if (stoppedByMe.current) {
      stoppedByMe.current = false;
      return;
    }
    setNote(before.asking ? `${name} said no` : `${name} stopped sharing their tiles`);
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [peek.mine, names]);

  if (peek.mine?.asking) return <span className="peek-status">Asking {names[peek.mine.seat]}…</span>;
  if (peek.mine)
    return (
      <span className="peek-status">
        <EyeIcon /> {names[peek.mine.seat]}'s tiles
        <button
          className="btn btn-small"
          onClick={() => {
            stoppedByMe.current = true;
            peek.stopMine?.();
          }}
        >
          Stop
        </button>
      </span>
    );
  return note ? <span className="peek-status peek-note">{note}</span> : null;
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline-icon">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
