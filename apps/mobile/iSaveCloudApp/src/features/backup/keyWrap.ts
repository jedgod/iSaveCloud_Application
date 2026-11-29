import {hmac} from '@noble/hashes/hmac';
import {scrypt} from '@noble/hashes/scrypt';
import {sha256} from '@noble/hashes/sha256';

/**
 * Passphrase wrapping of the 32-byte backup key ("wrap1"). The owner chooses a passphrase; the wrapped key can then be stored anywhere (the server, a note, e-mail) because it is
 * useless without the passphrase, which only the owner knows.
 *
 * Layout: version(1) | salt(16) | key XOR pad(32) | tag(32). The pad and the MAC key are derived from scrypt(passphrase, salt) and are different per wrap (fresh salt), so the pad is
 * used once. The tag authenticates version, salt and ciphertext, so a wrong passphrase or any tampering is rejected before a key is returned.
 */
const VERSION = 1;
const SCRYPT = {N: 2 ** 14, r: 8, p: 1, dkLen: 64};
const utf8 = (text: string) => new TextEncoder().encode(text.normalize('NFKC'));

export function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}
export function b64ToBytes(value: string): Uint8Array {
  const binary = globalThis.atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function derive(passphrase: string, salt: Uint8Array) {
  const out = scrypt(utf8(passphrase), salt, SCRYPT);
  return {pad: out.slice(0, 32), macKey: out.slice(32, 64)};
}

const tagOf = (macKey: Uint8Array, body: Uint8Array) => hmac(sha256, macKey, body);

export function wrapKey(keyBase64: string, passphrase: string, random: (n: number) => Uint8Array): string {
  if (passphrase.length < 10) throw new Error('Use a passphrase of at least 10 characters.');
  const key = b64ToBytes(keyBase64);
  if (key.length !== 32) throw new Error('The backup key must be 32 bytes.');
  const salt = random(16);
  const {pad, macKey} = derive(passphrase, salt);
  const body = new Uint8Array(1 + 16 + 32);
  body[0] = VERSION;
  body.set(salt, 1);
  for (let i = 0; i < 32; i += 1) body[17 + i] = key[i]! ^ pad[i]!;
  const out = new Uint8Array(body.length + 32);
  out.set(body);
  out.set(tagOf(macKey, body), body.length);
  return bytesToB64(out);
}

export function unwrapKey(wrappedBase64: string, passphrase: string): string {
  let raw: Uint8Array;
  try { raw = b64ToBytes(wrappedBase64); } catch { throw new Error('That wrapped key is not valid.'); }
  if (raw.length !== 81 || raw[0] !== VERSION) throw new Error('That wrapped key is not valid.');
  const body = raw.slice(0, 49);
  const {pad, macKey} = derive(passphrase, raw.slice(1, 17));
  const expected = tagOf(macKey, body);
  let diff = 0;
  for (let i = 0; i < 32; i += 1) diff |= expected[i]! ^ raw[49 + i]!;
  if (diff !== 0) throw new Error('Wrong passphrase, or the wrapped key was altered.');
  const key = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) key[i] = body[17 + i]! ^ pad[i]!;
  return bytesToB64(key);
}
