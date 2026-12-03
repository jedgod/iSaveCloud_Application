const path = require('path');
const {getDefaultConfig} = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../../..');
const sharedPackageRoot = path.resolve(workspaceRoot, 'packages/shared');
const uiPackageRoot = path.resolve(workspaceRoot, 'packages/ui');

const config = getDefaultConfig(projectRoot);

// Limit Metro crawling to the mobile app and shared workspace packages.
// Scanning the full workspace can crash on nested generated pack folders.
config.watchFolders = [
  sharedPackageRoot,
  uiPackageRoot,
  // Hoisted workspace dependencies (React, expo-modules-core, invariant, ...).
  path.resolve(workspaceRoot, 'node_modules'),
];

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
// Build-tool dependencies nested under hoisted @expo packages are never
// bundled, and OneDrive placeholders in them break Metro's crawl (EINVAL
// readlink).
config.resolver.blockList = [
  ...[].concat(config.resolver.blockList || []),
  // ...except metro-runtime: with expo hoisted to the workspace root, @expo/metro's own metro-runtime (a different patch version from the
  // root copy) is nested there, and Metro must be able to resolve its empty-module.js when bundling.
  /node_modules[\\/]@expo[\\/][^\\/]+[\\/]node_modules[\\/](?!metro-runtime[\\/])/,
  /node_modules[\\/]\.pnpm[\\/]/,
  // sharp is an API/web image library the app never bundles; its nested folders hold OneDrive placeholders that break the crawl (EINVAL readlink).
  /node_modules[\\/]sharp[\\/]/,
  // Native Gradle/Xcode sources and build output are never bundled by Metro.
  /node_modules[\\/].*[\\/](android|ios|expo-module-gradle-plugin)[\\/]/,
];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules/expo/node_modules'),
  // An install that has not been refreshed since expo moved to the workspace root still keeps expo's own dependencies (expo-font, ...) here.
  path.resolve(projectRoot, 'node_modules/expo/node_modules'),
];
config.resolver.disableHierarchicalLookup = true;
// extraNodeModules is only a fallback: a nested React copy otherwise wins.
// React and the native renderer must use the exact workspace-pinned version.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Expo's Metro wrapper imports its empty-module shim through a nested
  // metro-runtime path. In workspace installs that nested path may be an
  // incomplete OneDrive package placeholder, so resolve the workspace copy.
  if (moduleName.replace(/\\/g, '/').endsWith('/metro-runtime/src/modules/empty-module.js')) {
    return {
      type: 'sourceFile',
      filePath: path.resolve(workspaceRoot, 'node_modules/metro-runtime/src/modules/empty-module.js'),
    };
  }
  if (moduleName === 'react' || moduleName.startsWith('react/')) {
    return {
      type: 'sourceFile',
      filePath: require.resolve(moduleName, {paths: [workspaceRoot]}),
    };
  }
  return context.resolveRequest(context, moduleName, platform);
};
config.resolver.extraNodeModules = {
  expo: path.resolve(workspaceRoot, 'node_modules/expo'),
  react: path.resolve(workspaceRoot, 'node_modules/react'),
  'react-native': path.resolve(projectRoot, 'node_modules/react-native'),
};

module.exports = config;
