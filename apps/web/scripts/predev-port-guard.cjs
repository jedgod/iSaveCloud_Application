const { execSync } = require('node:child_process');

// Set SKIP_PORT_KILL=1 to bypass the port-kill step (e.g. in CI where a
// separate dev server should not be touched, or when running concurrent
// processes intentionally).
if (process.env.SKIP_PORT_KILL === '1') {
  process.stdout.write('Port guard: SKIP_PORT_KILL=1, skipping port 3800 check.\n');
  process.exit(0);
}

function clearPort(port) {
  const script = [
    `$connections = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue`,
    'if ($connections) {',
    '  $pids = $connections | Select-Object -ExpandProperty OwningProcess -Unique',
    '  foreach ($procId in $pids) { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }',
    `  Write-Output ('Stopped listeners on ${port}: ' + ($pids -join ', '))`,
    '} else {',
    `  Write-Output 'No listeners on ${port}'`,
    '}',
  ].join('; ');

  const output = execSync(
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "${script}"`,
    { encoding: 'utf8' },
  );

  if (output && output.trim()) {
    process.stdout.write(`${output.trim()}\n`);
  }
}

try {
  // Only clear the web port. Do not kill backend API ports.
  clearPort(3800);
} catch (error) {
  process.stdout.write('Port guard warning: unable to verify/clear required ports.\n');
}
