// Draws the app icon as SVG. `node scripts/icon.mjs` writes public/icons/*.svg; make-icons.ps1 turns them into PNGs.
import { mkdirSync, writeFileSync } from 'node:fs';

const SPOTS = {
  0: [], 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

// A tile 1 × 2 units centred on 0,0, like the game's TileFace.
function tile(top, bottom) {
  const half = (v, cy) => SPOTS[v].map(([x, y]) => `<circle cx="${x * 0.25}" cy="${cy + y * 0.25}" r="0.092" fill="url(#pip)"/>`).join('');
  return `
    <rect x="-0.5" y="-1" width="1" height="2" rx="0.13" fill="#000" opacity="0.35" transform="translate(0.05 0.07)"/>
    <rect x="-0.48" y="-0.98" width="0.96" height="1.96" rx="0.12" fill="url(#face)" stroke="#b9a57c" stroke-width="0.02"/>
    <line x1="-0.32" x2="0.32" y1="0" y2="0" stroke="#7d6c4c" stroke-width="0.035" stroke-linecap="round"/>
    <circle r="0.05" fill="#c8a45a"/>
    ${half(top, -0.5)}${half(bottom, 0.5)}`;
}

/** full: square to the edges (maskable / iPhone). Otherwise a rounded square with a wood rim. */
function icon({ full, scale }) {
  const s = 512;
  const bg = full
    ? `<rect width="${s}" height="${s}" fill="url(#felt)"/>`
    : `<rect x="8" y="8" width="496" height="496" rx="112" fill="url(#wood)"/>
       <rect x="34" y="34" width="444" height="444" rx="90" fill="url(#felt)" stroke="#1a0f08" stroke-opacity=".5" stroke-width="4"/>`;
  const k = 118 * scale; // pixels per tile unit
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}">
  <defs>
    <radialGradient id="felt" cx="50%" cy="42%" r="70%"><stop offset="0" stop-color="#1d6a4a"/><stop offset=".7" stop-color="#134d35"/><stop offset="1" stop-color="#0b3424"/></radialGradient>
    <linearGradient id="wood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7a4d27"/><stop offset=".5" stop-color="#5b391e"/><stop offset="1" stop-color="#2b190d"/></linearGradient>
    <radialGradient id="face" cx="38%" cy="30%" r="85%"><stop offset="0" stop-color="#fffaf0"/><stop offset=".65" stop-color="#f4ecd8"/><stop offset="1" stop-color="#dccca6"/></radialGradient>
    <radialGradient id="pip" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#4a4f4c"/><stop offset="1" stop-color="#141716"/></radialGradient>
  </defs>
  ${bg}
  <g transform="translate(256 262) scale(${k})">
    <g transform="translate(-0.46 0.04) rotate(-16)">${tile(6, 6)}</g>
    <g transform="translate(0.5 -0.02) rotate(13)">${tile(5, 3)}</g>
  </g>
</svg>`;
}

const out = new URL('../public/icons/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('icon.svg', out), icon({ full: false, scale: 1 }));
writeFileSync(new URL('icon-full.svg', out), icon({ full: true, scale: 0.92 }));
writeFileSync(new URL('icon-maskable.svg', out), icon({ full: true, scale: 0.84 }));
console.log('wrote public/icons/*.svg');
