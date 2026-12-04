# Domino Online — Plan

A private online domino game for playing with friends. See [RULES.md](RULES.md) for the game rules.

## Scope

**In**
- Private rooms: create a game → share a link / short code (e.g. `KX7P`) → friends join with a nickname.
- 2 players (Draw, to 100) or 4 players (Block, partners, to 150).
- Bots to fill empty seats.
- Reconnect: refresh or dropped connection gets your seat and hand back.
- Room settings set by the creator: mode, turn timer.
- Mobile-friendly (people join from a chat link).

**Out (for now)**
- Accounts, passwords, matchmaking, rankings, in-game chat, spectators, game history.

## Tech stack

| Part | Choice |
|---|---|
| Language | TypeScript everywhere |
| Rules engine | Pure TS package shared by server and client, unit-tested (Vitest) |
| Frontend | React + Vite, board drawn in SVG |
| Realtime | Node server with Socket.IO |
| State | In memory on the server (no database for v1) |
| Hosting | Frontend on Vercel/Netlify, server on Fly.io/Render (free tiers) |

**Server-authoritative:** the server shuffles, deals and checks every move. Each client only receives its own hand plus public info (tile counts, the line, scores), so nobody can see other hands from the browser.

## Project layout

```
domino/
  packages/
    engine/   # rules: deal, legal moves, play, draw, pass, scoring, round/game end
    server/   # rooms, sockets, timers, bots, reconnect
    client/   # React UI
```

## Milestones

1. **Rules engine + tests** — every rule in RULES.md covered by a test. No UI.
2. **Local game vs bots** — play in the browser against bots; get the board layout right (snaking line, doubles placed sideways, tap a tile then tap an end).
3. **Multiplayer** — rooms, join by link, seats/teams, turn timer with auto-play, reconnect.
4. **Polish** — animations, sounds, round summary and score screens, mobile tweaks.
5. **Deploy** — put it online and share the link.

## Status

- [x] Milestone 1 — rules engine in `packages/engine` (`npm test` from the root)
- [x] Milestone 2 — browser game vs bots in `packages/client`
- [x] Milestone 3 — online rooms in `packages/server` (Socket.IO): create/join by link or code, pick seats/partners, bots fill empty seats, turn clock on the server, refresh/reconnect back into your seat, leaving hands your tiles to a bot, "Next round" waits for everyone

- [x] Milestone 4 (first pass) — play passes to the right on screen; sounds (synthesised, mute button), drag tiles onto the board, 3D tiles, slide-in animation, last-tile highlight, turn glow, score pop, confetti, phone vibration

## Running it

Development (two terminals):

```
npm run dev:server   # game server on :3001
npm run dev:client   # web page on :5173 (forwards the socket to :3001)
```

Production (one process serves the page and the game):

```
npm run build
npm start            # PORT defaults to 3001
```

Rooms live in memory: restarting the server ends any games in progress.
