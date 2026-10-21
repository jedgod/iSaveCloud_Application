const path = require('path');
const {getDefaultConfig} = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../../..');
const sharedPackageRoot = path.resolve(workspaceRoot, 'packages/shared');
const uiPackageRoot = path.resolve(workspaceRoot, 'packages/ui');

const config = getDefaultConfig(projectRoot);

// Limit Metro crawling to the mobile app and shared workspace packages.
// Scanning the full workspace can crash on nested generated pack folders.
config.watchFolders = [sharedPackageRoot, uiPackageRoot];

// Force real Watchman for file watching. Expo's own config loader resets a
// literal `true` here back to `null` (see @expo/metro-config's
// loadUserConfig.js), which downstream disables Watchman for the actual
// Watcher (only affects the initial crawl, not watching). Without it, Metro
// falls back to calling fs.watch() on every directory individually
// (FallbackWatcher, since NativeWatcher only supports darwin), which times
// out after 4 minutes on this project's node_modules tree under OneDrive.
// A non-boolean truthy value survives their `=== true` check while still
// satisfying every downstream truthiness/`??` check.
config.resolver.useWatchman = 'true';
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules/expo/node_modules'),
];
config.resolver.disableHierarchicalLookup = true;
config.resolver.extraNodeModules = {
  expo: path.resolve(workspaceRoot, 'node_modules/expo'),
  react: path.resolve(workspaceRoot, 'node_modules/react'),
  'react-native': path.resolve(projectRoot, 'node_modules/react-native'),
};

module.exports = config;
