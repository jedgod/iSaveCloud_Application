'use strict';
// Share links and passcodes are bearer secrets. Generate them with a CSPRNG and enough entropy to be unguessable online:
//   share code: 16 random bytes (128 bits), Crockford-style base32 (26 characters)
//   passcode:   12 characters from a 31-symbol unambiguous alphabet (about 59 bits), typeable by a person
const crypto = require('crypto');

const BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PASSCODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.replace(/[IO01]/g, '').slice(0, 31);

function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function newShareCode() {
  return `SHR-${base32(crypto.randomBytes(16))}`;
}

function newPasscode() {
  let out = '';
  for (let i = 0; i < 12; i += 1) out += PASSCODE_ALPHABET[crypto.randomInt(PASSCODE_ALPHABET.length)];
  return out;
}

module.exports = {PASSCODE_ALPHABET, newPasscode, newShareCode};
