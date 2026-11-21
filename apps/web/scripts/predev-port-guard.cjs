const net = require('node:net');

if (process.env.SKIP_PORT_KILL === '1') {
  process.stdout.write('Port guard: SKIP_PORT_KILL=1, skipping port check.\n');
  process.exit(0);
}

const port = Number(process.env.WEB_PORT || 3810);
const probe = net.createServer();

probe.once('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `Port ${port} is occupied by another service. Refusing to terminate an unrelated process. ` +
        'Stop the identified service or update the web port configuration.',
    );
    process.exitCode = 1;
    return;
  }
  throw error;
});

probe.once('listening', () => {
  probe.close(() => {
    process.stdout.write(`Port ${port} is available.\n`);
  });
});

probe.listen(port);
