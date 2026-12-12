# The game in one container: builds the page, then runs the game server, which serves both the
# page and the live game connection on one port.
FROM node:22-slim

WORKDIR /app

# Packages first, so a code change doesn't reinstall everything. The dev tools (Vite to build,
# tsx to run the server) are needed, so they're included.
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/client/package.json packages/client/
COPY packages/server/package.json packages/server/
RUN npm ci --include=dev

COPY . .
RUN npm run build

ENV PORT=3001
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# Node itself, not npm, so stopping the container reaches the server straight away.
CMD ["node", "--import", "tsx", "packages/server/src/index.ts"]
