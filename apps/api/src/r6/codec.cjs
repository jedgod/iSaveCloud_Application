'use strict';
// Minimal, strict DER and CBOR readers for attestation evidence. They reject truncated, oversized and indefinite-length input.

const fail = (message) => Object.assign(new Error(message), { code: 'MALFORMED_EVIDENCE' });

function readTlv(buf, off = 0) {
  if (off >= buf.length) throw fail('DER: out of range');
  const b0 = buf[off];
  let p = off + 1;
  const cls = b0 >> 6;
  const constructed = Boolean(b0 & 0x20);
  let tag = b0 & 0x1f;
  if (tag === 0x1f) {
    tag = 0;
    let b;
    let n = 0;
    do {
      if (p >= buf.length || n++ > 3) throw fail('DER: bad tag');
      b = buf[p++];
      tag = (tag << 7) | (b & 0x7f);
    } while (b & 0x80);
  }
  if (p >= buf.length) throw fail('DER: truncated length');
  let len = buf[p++];
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4 || p + n > buf.length) throw fail('DER: bad length');
    len = 0;
    for (let i = 0; i < n; i += 1) len = len * 256 + buf[p++];
  }
  const end = p + len;
  if (end > buf.length) throw fail('DER: truncated value');
  return { cls, constructed, tag, value: buf.subarray(p, end), next: end, raw: buf.subarray(off, end) };
}

function children(value) {
  const out = [];
  let o = 0;
  while (o < value.length) {
    const t = readTlv(value, o);
    out.push(t);
    o = t.next;
  }
  return out;
}

function derInt(value) {
  let n = 0;
  for (const b of value) n = n * 256 + b;
  return n;
}

function derOid(value) {
  if (!value.length) throw fail('DER: empty OID');
  const parts = [Math.floor(value[0] / 40), value[0] % 40];
  let acc = 0;
  for (let i = 1; i < value.length; i += 1) {
    acc = acc * 128 + (value[i] & 0x7f);
    if (!(value[i] & 0x80)) {
      parts.push(acc);
      acc = 0;
    }
  }
  return parts.join('.');
}

// ---- CBOR (RFC 8949 subset used by Apple App Attest: uint, nint, bytes, text, array, map, simple)
function decodeCbor(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  let pos = 0;
  let depth = 0;
  const need = (n) => { if (pos + n > buf.length) throw fail('CBOR: truncated'); };
  const readLen = (info) => {
    if (info < 24) return info;
    const size = { 24: 1, 25: 2, 26: 4, 27: 8 }[info];
    if (!size) throw fail('CBOR: unsupported length form');
    need(size);
    let n = 0;
    for (let i = 0; i < size; i += 1) n = n * 256 + buf[pos++];
    if (!Number.isSafeInteger(n)) throw fail('CBOR: length too large');
    return n;
  };
  const item = () => {
    if (++depth > 16) throw fail('CBOR: too deep');
    need(1);
    const initial = buf[pos++];
    const major = initial >> 5;
    const info = initial & 0x1f;
    let result;
    if (major === 0) result = readLen(info);
    else if (major === 1) result = -1 - readLen(info);
    else if (major === 2 || major === 3) {
      const n = readLen(info);
      need(n);
      const bytes = buf.subarray(pos, pos + n);
      pos += n;
      result = major === 2 ? Buffer.from(bytes) : bytes.toString('utf8');
    } else if (major === 4) {
      const n = readLen(info);
      if (n > 4096) throw fail('CBOR: array too large');
      result = [];
      for (let i = 0; i < n; i += 1) result.push(item());
    } else if (major === 5) {
      const n = readLen(info);
      if (n > 1024) throw fail('CBOR: map too large');
      result = {};
      for (let i = 0; i < n; i += 1) {
        const k = item();
        if (typeof k !== 'string') throw fail('CBOR: non-text map key');
        result[k] = item();
      }
    } else if (major === 7) {
      if (info === 20) result = false;
      else if (info === 21) result = true;
      else if (info === 22) result = null;
      else throw fail('CBOR: unsupported simple value');
    } else throw fail('CBOR: unsupported major type');
    depth -= 1;
    return result;
  };
  const value = item();
  if (pos !== buf.length) throw fail('CBOR: trailing bytes');
  return value;
}

module.exports = { readTlv, children, derInt, derOid, decodeCbor };
