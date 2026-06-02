const fs = require('node:fs');
const path = require('node:path');

const distDir = path.join(process.cwd(), 'node_modules', '.cache', 'next-runtime');
const serverDir = path.join(distDir, 'server');
const cacheRoot = path.dirname(distDir);
const staleDevRuntimePattern = /^next-runtime-dev-\d+$/;

try {
  fs.mkdirSync(serverDir, { recursive: true });

  // Clean stale default .next markers that can confuse local tooling in locked paths.
  const legacyDotNext = path.join(process.cwd(), '.next');
  if (fs.existsSync(legacyDotNext)) {
    try {
      fs.rmSync(legacyDotNext, { recursive: true, force: true });
    } catch {
      // Non-fatal in locked OneDrive environments.
    }
  }

  if (fs.existsSync(cacheRoot)) {
    for (const entry of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !staleDevRuntimePattern.test(entry.name)) {
        continue;
      }

      try {
        fs.rmSync(path.join(cacheRoot, entry.name), {
          recursive: true,
          force: true,
          maxRetries: 2,
          retryDelay: 100,
        });
      } catch {
        // Non-fatal: a still-running dev process may own this folder.
      }
    }
  }

  process.stdout.write(`Next FS guard ready: ${distDir}\n`);
} catch (error) {
  process.stdout.write(`Next FS guard warning: ${error.message || error}\n`);
}
