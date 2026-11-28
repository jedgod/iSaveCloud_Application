import assert from 'node:assert/strict';
import http from 'node:http';
import {test} from 'node:test';
import {PORT, brandName, createServer, marketedCapacity, parseDevices, parseImei, parseProps} from './usb-agent.mjs';

test('parses adb devices -l, including unauthorised phones', () => {
  const out = 'List of devices attached\nLMX320969df2b0         device product:mh5lm-8m_xf model:LM_X320 device:mh5lm-8m transport_id:3\nR9TT703HH0Y            unauthorized transport_id:4\n';
  assert.deepEqual(parseDevices(out), [{serial: 'LMX320969df2b0', state: 'device', model: 'LM-X320'}, {serial: 'R9TT703HH0Y', state: 'unauthorized', model: ''}]);
});

test('reads a valid IMEI from the Parcel dump and rejects junk or a failed Luhn check', () => {
  const parcel = `Result: Parcel(\n  0x00000000: 00000000 0000000f 00350033 00380036 '........3.5.6.8.'\n  0x00000010: 00380039 00300031 00320031 00300032 '9.8.1.0.1.2.2.0.'\n  0x00000020: 00390030 00000030                   '0.9.0...        ')`;
  assert.equal(parseImei(parcel), '356898101220090');
  assert.equal(parseImei(parcel.replace('0.9.0', '0.9.1')), ''); // checksum fails
  assert.equal(parseImei("Result: Parcel(00000000 '....')"), '');
  assert.equal(parseImei('Error: permission denied'), '');
});

test('rounds the data partition up to the marketed capacity', () => {
  assert.equal(marketedCapacity(17310108), '32 GB'); // the LG: ~16.5 GB of /data
  assert.equal(marketedCapacity(22442992), '32 GB'); // the Galaxy A03s: ~21 GB of /data
  assert.equal(marketedCapacity(118 * 1024 * 1024), '128 GB');
  assert.equal(marketedCapacity(NaN), '');
});

test('reads properties from a bare getprop', () => {
  const props = parseProps(`[ro.product.model]: [LM-X320]
[ro.product.manufacturer]: [LGE]
[empty.one]: []
noise line
[ro.build.version.release]: [10]
`);
  assert.deepEqual(props, {'ro.product.model': 'LM-X320', 'ro.product.manufacturer': 'LGE', 'empty.one': '', 'ro.build.version.release': '10'});
});

test('names brands the way owners know them', () => {
  assert.equal(brandName('LGE'), 'LG');
  assert.equal(brandName('samsung'), 'Samsung');
  assert.equal(brandName('acme'), 'Acme');
});

test('the server only answers localhost hosts and the iSaveCloud web origin, read-only', async () => {
  process.env.USB_AGENT_PORT = String(PORT);
  const server = createServer();
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  const ask = (headers, method = 'GET', pathName = '/health') => new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port: PORT, path: pathName, method, headers}, (res) => { let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body})); });
    req.on('error', reject); req.end();
  });
  try {
    const ok = await ask({Host: `localhost:${PORT}`, Origin: 'http://localhost:3810'});
    assert.equal(ok.status, 200);
    assert.equal(ok.headers['access-control-allow-origin'], 'http://localhost:3810');
    assert.equal((await ask({Host: `evil.example:${PORT}`})).status, 403); // DNS rebinding
    assert.equal((await ask({Host: `localhost:${PORT}`, Origin: 'https://evil.example'})).status, 403); // another website
    assert.equal((await ask({Host: `localhost:${PORT}`}, 'POST')).status, 405); // read-only
    assert.equal((await ask({Host: `localhost:${PORT}`}, 'GET', '/device-detect?serial=a;rm%20-rf')).status, 400); // serial is validated, never passed to a shell
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
