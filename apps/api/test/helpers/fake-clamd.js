'use strict';
// Minimal clamd INSTREAM server for tests: reads the stream protocol exactly as clamd does and answers
// "stream: OK" or "stream: <name> FOUND" (EICAR marker). Behaviors: 'normal' | 'error' | 'garbage' | 'hang' | 'drop'.
const net = require('net');

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

function startFakeClamd(behavior = 'normal') {
  const received = [];
  const server = net.createServer(socket => {
    let buffer = Buffer.alloc(0);
    let commandSeen = false;
    const payload = [];
    socket.on('error', () => {});
    socket.on('data', data => {
      buffer = Buffer.concat([buffer, data]);
      if (!commandSeen) {
        const end = buffer.indexOf(0);
        if (end < 0) return;
        if (buffer.subarray(0, end).toString() !== 'zINSTREAM') return socket.destroy();
        commandSeen = true;
        buffer = buffer.subarray(end + 1);
      }
      for (;;) {
        if (buffer.length < 4) return;
        const length = buffer.readUInt32BE(0);
        if (length === 0) {
          const body = Buffer.concat(payload);
          received.push(body);
          if (behavior === 'hang') return; // never answers
          if (behavior === 'drop') return socket.destroy();
          if (behavior === 'error') return socket.end('INSTREAM size limit exceeded. ERROR\0');
          if (behavior === 'garbage') return socket.end('what is this\0');
          return socket.end(body.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
        }
        if (buffer.length < 4 + length) return;
        payload.push(buffer.subarray(4, 4 + length));
        buffer = buffer.subarray(4 + length);
      }
    });
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({port: server.address().port, received, close: () => new Promise(done => server.close(done))}));
  });
}

module.exports = {startFakeClamd, EICAR};
