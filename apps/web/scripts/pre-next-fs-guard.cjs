const fs = require('node:fs');
const path = require('node:path');

const distDir = path.join(process.cwd(), 'node_modules', '.cache', 'next-runtime');
const serverDir = path.join(distDir, 'server');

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

  // Development builds use PID-scoped next-runtime-dev-* directories. Never
  // remove them here: a previous launcher may still own one, and deleting its
  // webpack packs or trace file crashes that active Next.js process.

  process.stdout.write(`Next FS guard ready: ${distDir}\n`);
} catch (error) {
  process.stdout.write(`Next FS guard warning: ${error.message || error}\n`);
}
