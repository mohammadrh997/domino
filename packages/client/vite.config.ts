import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const SERVER = process.env.DOMINO_SERVER ?? 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    // The game server runs separately in development; forward its socket here.
    proxy: { '/socket.io': { target: SERVER, ws: true } },
  },
});
