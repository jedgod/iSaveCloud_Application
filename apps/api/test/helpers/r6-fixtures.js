/**
 * Test-only builders: DER/X.509 certificates with custom extensions, Android key-attestation chains, Apple App Attest
 * objects, and a CBOR encoder. These produce SYNTHETIC evidence signed by throw-away roots, so they exercise the verifier
 * logic exactly but are NOT evidence about real Google/Apple output (that needs real devices and the vendors' real roots).
 */
const crypto = require('crypto');

const len = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag, content) => Buffer.concat([Buffer.from(tag), len(content.length), content]);
const seq = (items) => tlv([0x30], Buffer.concat(items));
const set = (items) => tlv([0x31], Buffer.concat(items));
const octet = (b) => tlv([0x04], Buffer.from(b));
const bool = (v) => tlv([0x01], Buffer.from([v ? 0xff : 0x00]));
const int = (n) => { let h = n.toString(16); if (h.length % 2) h = `0${h}`; let b = Buffer.from(h, 'hex'); if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]); return tlv([0x02], b); };
const enumerated = (n) => tlv([0x0a], Buffer.from([n]));
const utf8 = (s) => tlv([0x0c], Buffer.from(s));
const utc = (d) => tlv([0x17], Buffer.from(`${d.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));
const bitstring = (b) => tlv([0x03], Buffer.concat([Buffer.from([0]), b]));
const ctx = (n, content) => tlv([0xa0 | n], content);
function oid(str) {
  const p = str.split('.').map(Number);
  const out = [p[0] * 40 + p[1]];
  for (const n of p.slice(2)) { const parts = [n & 0x7f]; let v = n >> 7; while (v) { parts.unshift((v & 0x7f) | 0x80); v >>= 7; } out.push(...parts); }
  return tlv([0x06], Buffer.from(out));
}
const name = (cn) => seq([set([seq([oid('2.5.4.3'), utf8(cn)])])]);
const ecdsaSha256 = seq([oid('1.2.840.10045.4.3.2')]);

function ec() { return crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }); }
const spki = (publicKey) => publicKey.export({ type: 'spki', format: 'der' });
const pem = (publicKey) => publicKey.export({ type: 'spki', format: 'pem' });

function cert({ subject, issuer, publicKey, signer, serial = 1, ca = false, extensions = [], notBefore = new Date(Date.now() - 86400000), notAfter = new Date(Date.now() + 86400000 * 365) }) {
  const exts = [...(ca ? [seq([oid('2.5.29.19'), bool(true), octet(seq([bool(true)]))])] : []), ...extensions.map((e) => seq([oid(e.oid), octet(e.value)]))];
  const tbs = seq([ctx(0, int(2)), int(serial), ecdsaSha256, name(issuer), seq([utc(notBefore), utc(notAfter)]), name(subject), spki(publicKey), ...(exts.length ? [ctx(3, seq(exts))] : [])]);
  const signature = crypto.sign('sha256', tbs, signer);
  return seq([tbs, ecdsaSha256, bitstring(signature)]);
}

// ---- Android key attestation
function keyDescription({ challenge, attestationLevel = 1, keymasterLevel = 1, bootState = 0, locked = true, pkg, digestHex, rootInTee = true, strongOnly = false }) {
  const rootOfTrust = tlv([0xbf, 0x85, 0x40], seq([octet(Buffer.alloc(32, 7)), bool(locked), enumerated(bootState), octet(Buffer.alloc(32, 9))]));
  const appId = tlv([0xbf, 0x85, 0x45], octet(seq([set([seq([octet(Buffer.from(pkg)), int(1)])]), set([octet(Buffer.from(digestHex, 'hex'))])])));
  void strongOnly;
  return seq([int(4), enumerated(attestationLevel), int(4), enumerated(keymasterLevel), octet(Buffer.from(challenge, 'utf8')), octet(Buffer.alloc(0)),
    seq([appId, ...(rootInTee ? [] : [rootOfTrust])]), seq([...(rootInTee ? [rootOfTrust] : [])])]);
}

function androidChain(opts) {
  const root = ec(), mid = ec(), leaf = opts.leafKey || ec();
  const rootCert = cert({ subject: 'Test Root', issuer: 'Test Root', publicKey: root.publicKey, signer: root.privateKey, ca: true, serial: 10 });
  const midCert = cert({ subject: 'Test Intermediate', issuer: 'Test Root', publicKey: mid.publicKey, signer: root.privateKey, ca: true, serial: 11, notAfter: opts.midNotAfter });
  const leafCert = cert({
    subject: 'Test Leaf', issuer: 'Test Intermediate', publicKey: leaf.publicKey, signer: opts.badSigner ? root.privateKey : mid.privateKey, serial: 12,
    extensions: opts.noExtension ? [] : [{ oid: '1.3.6.1.4.1.11129.2.1.17', value: keyDescription(opts) }],
    ...(opts.leafNotBefore ? { notBefore: opts.leafNotBefore } : {}), ...(opts.leafNotAfter ? { notAfter: opts.leafNotAfter } : {}),
  });
  const pemOf = (der) => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  // Optional: the device appends its own (possibly expired) copy of the root, and the verifier pins a re-issue of the same root key with other dates.
  const rootCopy = opts.rootCopy ? cert({ subject: 'Test Root', issuer: 'Test Root', publicKey: root.publicKey, signer: root.privateKey, ca: true, serial: 20, ...opts.rootCopy }) : null;
  const reissuedRootPem = opts.reissuedRoot ? pemOf(cert({ subject: 'Test Root', issuer: 'Test Root', publicKey: root.publicKey, signer: root.privateKey, ca: true, serial: 21, ...opts.reissuedRoot })) : undefined;
  return { reissuedRootPem, chain: [leafCert, midCert, ...(rootCopy ? [rootCopy] : [])].map((c) => c.toString('base64')), rootPem: `-----BEGIN CERTIFICATE-----\n${rootCert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`, rootDer: rootCert, leaf };
}

// ---- CBOR encoder (test side only)
function cbor(v) {
  const head = (major, n) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (typeof v === 'number') return head(0, v);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  return Buffer.concat([head(5, Object.keys(v).length), ...Object.entries(v).flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

const sha = (b) => crypto.createHash('sha256').update(b).digest();
const point = (publicKey) => { const j = publicKey.export({ format: 'jwk' }); return Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]); };

function authData({ appId, counter = 0, aaguid = Buffer.concat([Buffer.from('appattest'), Buffer.alloc(7)]), credentialId }) {
  const c = Buffer.alloc(4); c.writeUInt32BE(counter);
  const head = Buffer.concat([sha(Buffer.from(appId)), Buffer.from([0x40]), c]);
  if (!credentialId) return head;
  const l = Buffer.alloc(2); l.writeUInt16BE(credentialId.length);
  return Buffer.concat([head, aaguid, l, credentialId]);
}

function appleAttestation({ appId, challenge, counter = 0, aaguid, wrongNonce = false, keyIdOverride, leafKey }) {
  const root = ec(), mid = ec(), leaf = leafKey || ec();
  const keyId = keyIdOverride || sha(point(leaf.publicKey));
  const ad = authData({ appId, counter, aaguid, credentialId: keyId });
  const nonce = sha(Buffer.concat([ad, sha(Buffer.from(wrongNonce ? `${challenge}x` : challenge))]));
  const rootCert = cert({ subject: 'Apple Test Root', issuer: 'Apple Test Root', publicKey: root.publicKey, signer: root.privateKey, ca: true, serial: 20 });
  const midCert = cert({ subject: 'Apple Test Intermediate', issuer: 'Apple Test Root', publicKey: mid.publicKey, signer: root.privateKey, ca: true, serial: 21 });
  const leafCert = cert({ subject: 'Apple Test Leaf', issuer: 'Apple Test Intermediate', publicKey: leaf.publicKey, signer: mid.privateKey, serial: 22, extensions: [{ oid: '1.2.840.113635.100.8.2', value: seq([ctx(1, octet(nonce))]) }] });
  const attestation = cbor({ fmt: 'apple-appattest', attStmt: { x5c: [leafCert, midCert], receipt: Buffer.from('r') }, authData: ad });
  return { attestation: attestation.toString('base64'), keyId: keyId.toString('base64'), leaf, rootPem: `-----BEGIN CERTIFICATE-----\n${rootCert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n` };
}

function appleAssertion({ appId, message, counter, privateKey }) {
  const ad = authData({ appId, counter });
  const nonce = sha(Buffer.concat([ad, sha(Buffer.from(message))]));
  return cbor({ signature: crypto.sign('sha256', nonce, privateKey), authenticatorData: ad }).toString('base64url');
}

module.exports = { ec, pem, androidChain, appleAttestation, appleAssertion, cbor, sha, cert, seq, octet, ctx, oid };
