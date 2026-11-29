import {randomBytes} from 'crypto';
import {unwrapKey, wrapKey} from './keyWrap';

const rnd = (n: number) => new Uint8Array(randomBytes(n));
const key = Buffer.from(randomBytes(32)).toString('base64');

test('wraps and unwraps with the right passphrase', () => {
  expect(unwrapKey(wrapKey(key, 'correct horse battery', rnd), 'correct horse battery')).toBe(key);
});
test('wrong passphrase and tampering are rejected', () => {
  const wrapped = wrapKey(key, 'correct horse battery', rnd);
  expect(() => unwrapKey(wrapped, 'wrong horse battery')).toThrow();
  const bytes = Buffer.from(wrapped, 'base64'); bytes[20] ^= 1;
  expect(() => unwrapKey(bytes.toString('base64'), 'correct horse battery')).toThrow();
});
test('the wrapped form does not contain the key and differs each time', () => {
  const a = wrapKey(key, 'correct horse battery', rnd), b = wrapKey(key, 'correct horse battery', rnd);
  expect(a).not.toBe(b);
  expect(Buffer.from(a, 'base64').includes(Buffer.from(key, 'base64'))).toBe(false);
});
test('short passphrases are refused', () => { expect(() => wrapKey(key, 'short', rnd)).toThrow(); });
