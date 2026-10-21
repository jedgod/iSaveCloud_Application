const {spawnSync} = require('node:child_process');

try {
  require.resolve('.prisma/client');
  process.stdout.write('Prisma client already generated; skipping regeneration.\n');
  process.exit(0);
} catch {
  process.stdout.write('Prisma client missing; generating it now.\n');
}

const result = spawnSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['run', 'prisma:generate'],
  {stdio: 'inherit'},
);

process.exit(result.status ?? 1);
