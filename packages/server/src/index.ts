import { fileURLToPath } from 'node:url';
import { startServer } from './server';

const port = Number(process.env.PORT ?? 3001);
const staticDir = process.env.STATIC_DIR ?? fileURLToPath(new URL('../../client/dist', import.meta.url));

const server = startServer({ port, staticDir });
server.ready.then((p) => console.log(`Domino server on http://localhost:${p}`));
