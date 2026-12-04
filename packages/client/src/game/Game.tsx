import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { handPips, openEnds, otherPip, sameTile, tileKey, type End, type Tile } from '@domino/engine';
import { Board, type Ghost } from '../board/Board';
import { TileBack, TileFace, TileSvg } from '../board/TileFace';
import { sfx } from '../sound';
import type { GameController } from './controller';
import { RoundCard, ScoreSheet } from './RoundOverlay';
import { COUNT_MS, REVEAL_PAUSE_MS, useGameSounds, useMuted } from './useGameSounds';

interface Drag {
  key: string;
  tile: Tile;
  x: number;
  y: number;
  hot: End | null;
}

/** Which board end (if any) is under a screen point. */
function endAt(x: number, y: number): End | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const g = el.closest('[data-end]');
    if (g) return g.getAttribute('data-end') as End;
  }
  return null;
}

function overBoard(x: number, y: number): boolean {
  return document.elementsFromPoint(x, y).some((el) => el.closest('.board-wrap'));
}

const DRAG_START_PX = 8;

type SeatPos = 'top' | 'left' | 'right';

export function Game({ c }: { c: GameController }) {
  const { view, names } = c;
  const me = view.you;
  const players = view.handCounts.length;
  const teams = view.mode === 'block4';
  const [selected, setSelected] = useState<string | null>(null);
  const myTurn = view.phase === 'playing' && view.current === me;
  const turnKey = `${view.round}:${view.line.length}:${view.current}:${view.phase}`;

  const [drag, setDrag] = useState<Drag | null>(null);
  const press = useRef<{ key: string; tile: Tile; x: number; y: number; dragging: boolean } | null>(null);
  const [muted, setMuted] = useMuted();
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSheetOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheetOpen]);
  const roundOver = view.phase !== 'playing' && view.roundResult !== null;
  useGameSounds(view, c.turnRemainingMs, c.timerSeconds);

  // End of a round: hands flip up, pips count up, then the lowest hand is marked and the result shows.
  const [counted, setCounted] = useState(false);
  useEffect(() => {
    setCounted(false);
    if (!roundOver) return;
    const t = setTimeout(() => setCounted(true), REVEAL_PAUSE_MS + COUNT_MS + 100);
    return () => clearTimeout(t);
  }, [roundOver, view.round]);
  const marked = useMemo(() => {
    const r = view.roundResult;
    if (!roundOver || !r) return new Set<number>();
    if (r.winner !== null) return new Set([r.winner]);
    // A tie: mark every hand that shares the lowest count.
    const low = Math.min(...r.pips);
    return new Set(r.pips.flatMap((p, i) => (p === low ? [i] : [])));
  }, [roundOver, view.roundResult]);

  // Who just passed: a little "Pass" bubble by their seat for a moment.
  const [passed, setPassed] = useState<{ seat: number; id: number } | null>(null);
  const prevView = useRef(view);
  useEffect(() => {
    const p = prevView.current;
    prevView.current = view;
    if (p === view || p.round !== view.round || p.phase !== 'playing') return;
    const played = view.line.length > p.line.length;
    const drew = view.boneyardCount < p.boneyardCount;
    if (!played && !drew && p.current !== view.current) {
      const id = Date.now();
      setPassed({ seat: p.current, id });
      const t = setTimeout(() => setPassed((cur) => (cur?.id === id ? null : cur)), 1800);
      return () => clearTimeout(t);
    }
  }, [view]);

  // Drop the selection whenever the turn moves on.
  useEffect(() => {
    setSelected(null);
    setDrag(null);
    press.current = null;
  }, [turnKey]);

  const sideNames = teams ? ['Us', 'Them'] : [names[0]!, names[1]!];
  // In 4p "Us" is always your team.
  const sideLabel = (side: number) => (teams ? (side === view.yourTeam ? 'Us' : 'Them') : sideNames[side]!);

  const hand = useMemo(() => view.hand.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), [view.hand]);
  const movesFor = (t: Tile) => view.legalMoves.filter((m) => sameTile(m.tile, t));

  const ghosts: Ghost[] = useMemo(() => {
    if (!selected || !myTurn) return [];
    const t = hand.find((h) => tileKey(h) === selected);
    const ends = openEnds(view.line);
    if (!t) return [];
    if (!ends) {
      // First tile of the round: it goes in the middle.
      if (movesFor(t).length === 0) return [];
      return [{ end: 'right' as End, placed: { tile: t, left: t[0], right: t[1], player: me, order: 0 } }];
    }
    return view.legalMoves
      .filter((m) => sameTile(m.tile, t))
      .map((m) => {
        const pip = m.end === 'left' ? ends.left : ends.right;
        const other = otherPip(t, pip);
        const order = view.line.length;
        return {
          end: m.end,
          placed:
            m.end === 'left'
              ? { tile: t, left: other, right: pip, player: me, order }
              : { tile: t, left: pip, right: other, player: me, order },
        };
      });
  }, [selected, myTurn, view.line, view.legalMoves, hand, me]);

  function onTapTile(t: Tile) {
    if (!myTurn) return;
    const moves = movesFor(t);
    if (moves.length === 0) return;
    if (moves.length === 1) {
      c.act({ type: 'play', player: me, tile: t, end: moves[0]!.end });
      return;
    }
    const key = tileKey(t);
    setSelected(selected === key ? null : key);
  }

  function onPickEnd(end: End) {
    const t = hand.find((h) => tileKey(h) === selected);
    if (t) c.act({ type: 'play', player: me, tile: t, end });
  }

  // Hold a tile and drag it onto the board. A short press without moving is a tap.
  // The drag is followed on the window, so the drop is seen wherever the pointer is let go.
  const handlers = useRef({ move: onPointerMove, up: onPointerUp, cancel: onPointerCancel });
  handlers.current = { move: onPointerMove, up: onPointerUp, cancel: onPointerCancel };

  function onPointerDown(e: RPointerEvent<HTMLButtonElement>, t: Tile) {
    if (!myTurn || movesFor(t).length === 0 || e.button !== 0) return;
    e.preventDefault();
    press.current = { key: tileKey(t), tile: t, x: e.clientX, y: e.clientY, dragging: false };
    const move = (ev: PointerEvent) => handlers.current.move(ev);
    const up = (ev: PointerEvent) => {
      stop();
      handlers.current.up(ev);
    };
    const cancel = () => {
      stop();
      handlers.current.cancel();
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }

  function onPointerMove(e: PointerEvent) {
    const p = press.current;
    if (!p) return;
    if (!p.dragging) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START_PX) return;
      p.dragging = true;
      setSelected(p.key); // shows where it can go
      sfx.pick();
    }
    setDrag({ key: p.key, tile: p.tile, x: e.clientX, y: e.clientY, hot: endAt(e.clientX, e.clientY) });
  }

  function onPointerUp(e: PointerEvent) {
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (!p.dragging) {
      onTapTile(p.tile);
      return;
    }
    setDrag(null);
    const moves = movesFor(p.tile);
    const hot = endAt(e.clientX, e.clientY);
    let end: End | null = hot && moves.some((m) => m.end === hot) ? hot : null;
    // Dropped anywhere on the board and it only fits one way: play it there.
    if (!end && moves.length === 1 && overBoard(e.clientX, e.clientY)) end = moves[0]!.end;
    if (end) c.act({ type: 'play', player: me, tile: p.tile, end });
    else if (moves.length === 1) setSelected(null);
  }

  function onPointerCancel() {
    press.current = null;
    setDrag(null);
  }

  let status: string;
  if (view.phase !== 'playing') status = 'Round over';
  else if (!myTurn)
    status = c.offline[view.current]
      ? `Waiting for ${names[view.current]} (offline)…`
      : `${names[view.current]} is thinking…`;
  else if (view.mustOpenWith) status = 'You have 6|6: tap it to start the round';
  else if (drag) status = 'Drop it on a glowing spot';
  else if (selected) status = 'Tap a glowing spot to choose the end';
  else if (view.canDraw) status = 'No tile fits: draw from the boneyard';
  else if (view.canPass) status = 'No tile fits, so you pass…';
  else status = view.line.length === 0 ? 'Your turn: play any tile' : 'Your turn: tap or drag a tile';

  // Seats around the table. Play passes to the right: the player after you sits on your right.
  const around: { player: number; pos: SeatPos }[] =
    players === 2
      ? [{ player: (me + 1) % 2, pos: 'top' }]
      : [
          { player: (me + 1) % 4, pos: 'right' },
          { player: (me + 2) % 4, pos: 'top' },
          { player: (me + 3) % 4, pos: 'left' },
        ];

  return (
    <div className={`game game-${players}p ${roundOver ? 'game-round-over' : ''}`}>
      <header className="topbar">
        <button className="link-btn" onClick={c.onQuit} aria-label="Leave the game">
          ← {c.roomCode ? 'Leave' : 'Menu'}
        </button>
        <div
          className="scores"
          onClick={() => setSheetOpen((o) => !o)}
          role="button"
          title="Score sheet"
          aria-label="Show the score sheet"
        >
          {[view.yourTeam, 1 - view.yourTeam].map((side) => (
            <div key={side} className={`score ${side === view.yourTeam ? 'score-mine' : ''}`}>
              <span className="score-name">{sideLabel(side)}</span>
              <span key={view.scores[side]} className="score-value score-pop">
                {view.scores[side]}
              </span>
            </div>
          ))}
          <div className="score-target" title={`First side to ${view.targetScore} wins`}>
            <span>first to</span>
            <b>{view.targetScore}</b>
          </div>
        </div>
        <div className="round-label">
          {c.roomCode && <span className="room-chip">{c.roomCode}</span>}
          <span className="round-text">Round {view.round}</span>
          <button
            className="icon-btn"
            onClick={() => setSheetOpen((o) => !o)}
            aria-label="Score sheet"
            title="Score sheet"
          >
            <SheetIcon />
          </button>
          <button
            className="icon-btn"
            onClick={() => setMuted(!muted)}
            aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
            title={muted ? 'Sound off' : 'Sound on'}
          >
            {muted ? <SpeakerOff /> : <SpeakerOn />}
          </button>
        </div>
      </header>

      <main className="table">
        {around.map(({ player, pos }) => (
          <Seat
            key={player}
            pos={pos}
            name={names[player]!}
            count={view.handCounts[player]!}
            active={view.phase === 'playing' && view.current === player}
            partner={teams && player % 2 === me % 2}
            offline={c.offline[player]!}
            bot={c.bots[player]!}
            passId={passed?.seat === player ? passed.id : null}
            revealed={view.revealedHands?.[player] ?? null}
            winner={counted && marked.has(player)}
          />
        ))}

        <div className="board-wrap">
          <Board
            line={view.line}
            ghosts={ghosts}
            onPickEnd={onPickEnd}
            hotEnd={drag?.hot ?? null}
            me={me}
            players={players}
          />
          {view.mode === 'draw2' && (
            <div className="boneyard" title="Tiles left to draw">
              <svg viewBox="-0.52 -1.02 1.04 2.04" className="boneyard-tile">
                <TileBack />
              </svg>
              <span>{view.boneyardCount}</span>
            </div>
          )}
          {!roundOver && (
            <ul className="log" aria-live="polite">
              {c.log.slice(-3).map((e) => (
                <li key={e.id}>{e.text}</li>
              ))}
            </ul>
          )}
        </div>
      </main>

      {sheetOpen && (
        <div className="sheet-pop" onClick={() => setSheetOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <ScoreSheet view={view} sideLabel={sideLabel} onClose={() => setSheetOpen(false)} />
          </div>
        </div>
      )}

      <footer className={`me ${myTurn ? 'me-active' : ''}`}>
        {roundOver && counted && <RoundCard view={view} names={names} sideLabel={sideLabel} teams={teams} c={c} compact />}
        <div className="me-bar">
          <span className="me-name">
            {roundOver && view.roundResult!.winner === me && <span className="winner-star">★</span>}
            {names[me]}
            {myTurn && <span className="turn-dot" />}
          </span>
          <span className="status">{status}</span>
          <span className="me-actions">
            {myTurn && view.canDraw && (
              <button className="btn btn-primary" onClick={() => c.act({ type: 'draw', player: me })}>
                Draw
              </button>
            )}
            {passed?.seat === me && (
              <span key={passed.id} className="pass-bubble pass-bubble-me">
                Pass
              </span>
            )}
          </span>
        </div>
        <div className="timer-track">
          {myTurn && c.timerSeconds > 0 && c.turnRemainingMs !== null && (
            <TimerBar key={turnKey} totalMs={c.timerSeconds * 1000} remainingMs={c.turnRemainingMs} />
          )}
        </div>
        <div className="hand">
          {hand.map((t) => {
            const key = tileKey(t);
            const playable = myTurn && movesFor(t).length > 0;
            return (
              <button
                key={key}
                className={[
                  'hand-tile',
                  playable ? 'playable' : '',
                  myTurn && !playable ? 'dim' : '',
                  selected === key ? 'selected' : '',
                  drag?.key === key ? 'lifted' : '',
                ].join(' ')}
                // Mouse and touch go through the pointer handlers; keyboard "clicks" (detail 0) still work.
                onClick={(e) => e.detail === 0 && onTapTile(t)}
                onPointerDown={(e) => onPointerDown(e, t)}
                onContextMenu={(e) => e.preventDefault()}
                disabled={!playable}
                aria-label={`Tile ${t[0]} ${t[1]}`}
              >
                <TileSvg top={t[0]} bottom={t[1]} />
              </button>
            );
          })}
          {roundOver && (
            <span className={`hand-pips ${counted && marked.has(me) ? 'hand-pips-marked' : ''}`}>
              {counted && marked.has(me) && <span className="winner-star">★</span>}
              {hand.length === 0 ? 'out!' : <CountUp to={handPips(hand)} />}
            </span>
          )}
        </div>
      </footer>

      {drag && (
        <div className="drag-tile" style={{ left: drag.x, top: drag.y }} aria-hidden>
          <TileSvg top={drag.tile[0]} bottom={drag.tile[1]} />
        </div>
      )}

    </div>
  );
}

/** Counts down from whatever was left when your turn began (mounted fresh each turn). */
function TimerBar({ totalMs, remainingMs }: { totalMs: number; remainingMs: number }) {
  const [delay] = useState(() => -Math.max(0, totalMs - remainingMs));
  return (
    <div
      className="timer-fill"
      style={{ animationDuration: `${totalMs}ms`, animationDelay: `${delay}ms` }}
    />
  );
}

function Seat({
  pos,
  name,
  count,
  active,
  partner,
  offline,
  bot,
  passId,
  revealed,
  winner,
}: {
  pos: SeatPos;
  name: string;
  count: number;
  active: boolean;
  partner: boolean;
  offline: boolean;
  bot: boolean;
  passId: number | null;
  /** Face-up tiles once the round is over. */
  revealed: Tile[] | null;
  winner: boolean;
}) {
  const side = pos !== 'top';
  return (
    <div
      className={[
        'seat',
        `seat-${pos}`,
        active ? 'seat-active' : '',
        offline ? 'seat-offline' : '',
        revealed ? 'seat-revealed' : '',
        winner ? 'seat-winner' : '',
      ].join(' ')}
    >
      {passId !== null && (
        <span key={passId} className="pass-bubble">
          Pass
        </span>
      )}
      <div className="seat-label">
        {winner && <span className="winner-star">★</span>}
        <span className="seat-name">{name}</span>
        {partner && <span className="tag">partner</span>}
        {bot && <span className="tag tag-dim">bot</span>}
        {offline && <span className="tag tag-dim">offline</span>}
        {active && (
          <span className="thinking" aria-label="thinking">
            <i />
            <i />
            <i />
          </span>
        )}
      </div>
      {revealed ? (
        <div className="seat-tiles seat-tiles-open" aria-label={`${revealed.length} tiles left`}>
          {revealed.length === 0 && <span className="seat-out">out!</span>}
          {revealed.map((t) =>
            side ? (
              <svg key={tileKey(t)} viewBox="-1.02 -0.52 2.04 1.04" className="open-tile open-tile-side">
                <g transform={`rotate(${pos === 'left' ? -90 : 90})`}>
                  <TileFace top={t[0]} bottom={t[1]} />
                </g>
              </svg>
            ) : (
              <TileSvg key={tileKey(t)} top={t[0]} bottom={t[1]} className="open-tile" />
            ),
          )}
          {revealed.length > 0 && (
            <span className="seat-count seat-pips">
              <CountUp to={handPips(revealed)} />
            </span>
          )}
        </div>
      ) : (
        <div className="seat-tiles" aria-label={`${count} tiles`}>
          {/* Seats at the sides hold their tiles lying sideways, stacked in one column. */}
          {Array.from({ length: count }, (_, i) =>
            pos === 'top' ? (
              <svg key={i} viewBox="-0.52 -1.02 1.04 2.04" className="back-tile">
                <TileBack />
              </svg>
            ) : (
              <svg key={i} viewBox="-1.02 -0.52 2.04 1.04" className="back-tile back-tile-side">
                <g transform="rotate(90)">
                  <TileBack />
                </g>
              </svg>
            ),
          )}
          <span className="seat-count">{count}</span>
        </div>
      )}
    </div>
  );
}

function SpeakerOn() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

function SpeakerOff() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M17 9l5 6M22 9l-5 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** A number that climbs from 0 to `to` after the tiles have flipped up. */
function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now() + REVEAL_PAUSE_MS;
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / COUNT_MS));
      setN(Math.round(to * (1 - Math.pow(1 - k, 2))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <span className="count-up">{n}</span>;
}

function SheetIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <rect x="5" y="3" width="14" height="18" rx="2" stroke="currentColor" strokeWidth="2" fill="none" />
      <path d="M8.5 8h7M8.5 12h7M8.5 16h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
