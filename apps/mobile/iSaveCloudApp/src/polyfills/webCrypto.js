// Browsers expose crypto.randomUUID and crypto.subtle only in secure contexts (HTTPS or localhost). The Expo web build opened
// over the LAN (e.g. http://10.0.0.176:8082) is not one, so expo-crypto's web randomUUID() and digestStringAsync() throw
// (sign-up / device registration fail). crypto.getRandomValues is available in every context, and SHA digests can be computed
// in JS with @noble/hashes (already an app dependency). Web only: native builds keep expo-crypto's native module.
import {Platform} from 'react-native';
import {sha1} from '@noble/hashes/sha1';
import {sha256} from '@noble/hashes/sha256';
import {sha384, sha512} from '@noble/hashes/sha512';

const webCrypto = Platform.OS === 'web' && typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;

function define(target, name, value) {
  try {
    Object.defineProperty(target, name, {value, configurable: true, writable: true});
  } catch {
    target[name] = value;
  }
}

if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
  if (typeof webCrypto.randomUUID !== 'function') {
    define(webCrypto, 'randomUUID', () => {
      const bytes = webCrypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
      bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    });
  }

  if (!webCrypto.subtle) {
    const hashes = {'SHA-1': sha1, 'SHA-256': sha256, 'SHA-384': sha384, 'SHA-512': sha512};
    // Digest only. Encryption/signing (importKey, sign, encrypt, ...) still require a secure context.
    define(webCrypto, 'subtle', {
      async digest(algorithm, data) {
        const name = String(typeof algorithm === 'string' ? algorithm : algorithm?.name || '').toUpperCase();
        const hash = hashes[name];
        if (!hash) throw new Error(`Digest algorithm ${name} is not available on insecure origins.`);
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        return hash(bytes).slice().buffer;
      },
    });
  }
}
