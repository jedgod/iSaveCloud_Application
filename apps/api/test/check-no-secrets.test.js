const {scanText} = require('../../../scripts/check-no-secrets.cjs');

describe('secret scanner', () => {
  test('flags RevenueCat-style keys and long hex webhook secrets without echoing them', () => {
    const fakeSecret = `sk_${'A'.repeat(28)}`;
    const fakeHex = 'a1'.repeat(32);
    const out = scanText('.env.example', `REVENUECAT_SECRET_KEY=${fakeSecret}\nREVENUECAT_WEBHOOK_SECRET=${fakeHex}\n`);
    expect(out.map(f => f.rule)).toEqual(expect.arrayContaining(['revenuecat-secret-key', 'long-hex-secret-assignment']));
    expect(JSON.stringify(out)).not.toContain(fakeSecret);
    expect(JSON.stringify(out)).not.toContain(fakeHex);
  });
  test('flags a non-placeholder secret in an example file but allows placeholders', () => {
    expect(scanText('apps/api/.env.example', 'JWT_SECRET=this-looks-like-a-real-secret-value-123\n').map(f => f.rule)).toContain('non-placeholder-value-in-example-file');
    expect(scanText('apps/api/.env.example', 'JWT_SECRET=your_secret_here\nREVENUECAT_SECRET_KEY=your_secret_key\nPORT=4111\nFILE_ENCRYPTION_KEY=\n')).toEqual([]);
  });
  test('flags private key blocks; ordinary code is clean', () => {
    // assembled at runtime so this file does not itself contain a key marker (the scanner would flag it)
    const marker = `${'-'.repeat(5)}BEGIN ${'PRIVATE'} KEY${'-'.repeat(5)}`;
    expect(scanText('x.js', marker).map(f => f.rule)).toContain('private-key-block');
    expect(scanText('x.js', "const key = process.env.REVENUECAT_SECRET_KEY;\n")).toEqual([]);
  });
});
