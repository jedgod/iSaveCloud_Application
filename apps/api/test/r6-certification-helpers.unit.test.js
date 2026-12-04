'use strict';
const {parseDigests, sameSet, sanitize} = require('../../device-agent/certification/lib.cjs');

describe('R6 certification helpers', () => {
  test('digests are read from apksigner output, normalised, and compared as sets', () => {
    const out = 'Signer #1 certificate DN: CN=x\nSigner #1 certificate SHA-256 digest: AB' + 'cd'.repeat(31) + '\nSigner #1 certificate SHA-1 digest: 00';
    const [d] = parseDigests(out);
    expect(d).toBe('ab' + 'cd'.repeat(31));
    expect(sameSet([d], ['ab' + 'cd'.repeat(31)])).toBe(true);
    expect(sameSet([d], [d, 'ee'.repeat(32)])).toBe(false);
    expect(sameSet([d, d], [d, d])).toBe(false);
    expect(parseDigests('no digests here')).toEqual([]);
  });
  test('evidence never carries an authorization code, token, PEM or private key', () => {
    const code = require('crypto').randomBytes(32).toString('base64url');
    expect(code).toHaveLength(43);
    const text = sanitize(`code ${code} Authorization: Bearer abc.def.ghi -----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----`);
    expect(text).not.toContain(code); expect(text).not.toContain('abc.def.ghi'); expect(text).not.toContain('MIIB');
  });
});
