const dns = require('dns').promises;
const https = require('https');
const net = require('net');
const crypto = require('crypto');

// Outbound webhooks go to admin-supplied URLs, so every request is resolved first and refused if it
// would reach a private, loopback, link-local or otherwise internal address (SSRF protection).
function ipv4ToInt(ip) {
  return ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
}
const BLOCKED_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
function isPrivateAddress(address) {
  const ip = String(address || '').toLowerCase();
  if (net.isIPv4(ip)) {
    const value = ipv4ToInt(ip);
    return BLOCKED_V4.some(([base, bits]) => {
      const size = 2 ** (32 - bits);
      const start = ipv4ToInt(base);
      return value >= start && value < start + size;
    });
  }
  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    const mapped = ip.match(/^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const high = parseInt(mappedHex[1], 16);
      const low = parseInt(mappedHex[2], 16);
      return isPrivateAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    const first = parseInt(ip.split(':')[0] || '0', 16);
    return (
      (first & 0xffc0) === 0xfe80 || // link-local
      (first & 0xfe00) === 0xfc00 || // unique local
      (first & 0xff00) === 0xff00 || // multicast
      ip.startsWith('2001:db8')
    );
  }
  return true;
}

async function resolvePublicAddress(hostname) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))
    throw new Error('This address is not reachable from the internet.');
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('This address is not reachable from the internet.');
    return {address: host, family: net.isIPv6(host) ? 6 : 4};
  }
  const records = await dns.lookup(host, {all: true});
  if (!records.length) throw new Error('The host name could not be resolved.');
  if (records.some(record => isPrivateAddress(record.address)))
    throw new Error('This host resolves to a private or internal address.');
  return records[0];
}

function sign(secret, timestamp, body) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

// Sends one signed JSON event. Never follows redirects and never throws: it reports the outcome.
async function deliver(rawUrl, body, secret, {timeoutMs = 5000} = {}) {
  let url;
  try {
    url = new URL(rawUrl);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Only HTTPS endpoints are allowed.');
    const target = await resolvePublicAddress(url.hostname);
    const timestamp = Math.floor(Date.now() / 1000);
    return await new Promise(resolve => {
      const request = https.request(
        {
          hostname: url.hostname.replace(/^\[|\]$/g, ''),
          port: url.port || 443,
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          servername: net.isIP(url.hostname) ? undefined : url.hostname,
          // Connect to the address that was just validated, so DNS cannot change between check and use.
          lookup: (_host, _options, callback) => callback(null, target.address, target.family),
          timeout: timeoutMs,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            'User-Agent': 'iSaveCloud-Webhooks/1.0',
            'X-iSaveCloud-Signature': `t=${timestamp},v1=${sign(secret, timestamp, body)}`,
          },
        },
        response => {
          response.resume();
          response.on('end', () => {
            const ok = response.statusCode >= 200 && response.statusCode < 300;
            resolve({ok, status: response.statusCode, error: ok ? null : `HTTP ${response.statusCode}`});
          });
        },
      );
      request.on('timeout', () => request.destroy(new Error('The endpoint timed out.')));
      request.on('error', error => resolve({ok: false, status: null, error: String(error.message || 'Connection failed').slice(0, 200)}));
      request.end(body);
    });
  } catch (error) {
    return {ok: false, status: null, error: String(error.message || 'Delivery failed').slice(0, 200)};
  }
}

module.exports = {deliver, isPrivateAddress, resolvePublicAddress, sign};
