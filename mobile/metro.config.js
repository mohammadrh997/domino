// The app shares the game rules (packages/engine) and the board layout (packages/client/src/board/layout.ts)
// with the website by reading them straight from those folders. Nothing here changes them.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const root = path.resolve(__dirname, '..');
const engine = path.join(root, 'packages/engine/src');
const board = path.join(root, 'packages/client/src/board');

config.watchFolders = [engine, board];
// Packages come only from the app's own node_modules, never the website's.
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')];

const resolveNext = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === '@domino/engine') return { type: 'sourceFile', filePath: path.join(engine, 'index.ts') };
  return (resolveNext ?? context.resolveRequest)(context, name, platform);
};

module.exports = config;
