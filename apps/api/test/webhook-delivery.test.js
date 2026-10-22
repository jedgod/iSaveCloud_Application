const {deliver, isPrivateAddress, resolvePublicAddress, sign} = require('../src/lib/webhook-delivery');

describe('webhook delivery safety', () => {
  test.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::10.0.0.1',
  ])('%s is treated as internal', address => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  test.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])('%s is public', address => {
    expect(isPrivateAddress(address)).toBe(false);
  });

  test('refuses internal hosts before connecting', async () => {
    await expect(resolvePublicAddress('localhost')).rejects.toThrow(/not reachable/);
    await expect(resolvePublicAddress('db.internal')).rejects.toThrow(/not reachable/);
    await expect(resolvePublicAddress('127.0.0.1')).rejects.toThrow(/not reachable/);
    await expect(resolvePublicAddress('[::1]')).rejects.toThrow(/not reachable/);
  });

  test('deliver reports a refusal instead of throwing', async () => {
    expect(await deliver('https://127.0.0.1/hook', '{}', 'secret')).toMatchObject({ok: false, status: null});
    expect((await deliver('http://example.com/hook', '{}', 'secret')).error).toMatch(/HTTPS/);
    expect((await deliver('https://user:pass@example.com/hook', '{}', 'secret')).ok).toBe(false);
    expect((await deliver('not a url', '{}', 'secret')).ok).toBe(false);
  });

  test('signatures depend on the secret, timestamp and body', () => {
    const base = sign('secret', 100, '{"a":1}');
    expect(base).toMatch(/^[a-f0-9]{64}$/);
    expect(sign('other', 100, '{"a":1}')).not.toBe(base);
    expect(sign('secret', 101, '{"a":1}')).not.toBe(base);
    expect(sign('secret', 100, '{"a":2}')).not.toBe(base);
    expect(sign('secret', 100, '{"a":1}')).toBe(base);
  });
});
