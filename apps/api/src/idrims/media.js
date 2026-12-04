'use strict';
// IDRIMS R8.4: image intake. Every image, catalog or ownership, is decoded and re-encoded to WebP here, so what is stored is a sanitized derivative
// (no EXIF/GPS, no embedded payloads, single frame, bounded pixels) and never the uploaded bytes. Ownership photos are NOT original forensic evidence.
const { createHash, randomUUID } = require('node:crypto');

const MAX_BYTES = 5 * 1024 * 1024;
const fail = (code, status = 400) => Object.assign(new Error(code), { status, code });

async function sanitizeImage(sharp, bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_BYTES) throw fail('INVALID_IMAGE_SIZE');
  let output;
  try {
    const image = sharp(bytes, { limitInputPixels: 16000000, failOn: 'error' });
    const metadata = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) > 1) throw fail('INVALID_IMAGE_FORMAT');
    output = await image.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch (error) {
    if (error.code === 'INVALID_IMAGE_FORMAT') throw error;
    throw fail('INVALID_IMAGE'); // a decoder message can describe the file's internals; the caller only ever sees this code
  }
  if (output.length > MAX_BYTES) throw fail('IMAGE_TOO_LARGE');
  return { id: randomUUID(), bytes: output, sha256: createHash('sha256').update(output).digest('hex') };
}

/** License metadata is an assertion by the uploader, not proof of legal rights. It is stored and audited, never verified. */
function licenseFields(body) {
  const fields = ['source', 'license', 'licenseReference'];
  if (!fields.every((key) => typeof body?.[key] === 'string' && body[key].trim().length > 0 && body[key].length <= 2000) || body.rightsConfirmed !== true) throw fail('LICENSE_REQUIRED');
  return fields.map((key) => body[key].trim());
}

/** Strict base64 with a hard length ceiling checked before any decoding (7 MiB of text decodes to about 5 MiB). */
function decodeUpload(value) {
  if (typeof value !== 'string' || value.length > 6990508 || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw fail('INVALID_UPLOAD');
  return Buffer.from(value, 'base64');
}

module.exports = { MAX_BYTES, sanitizeImage, licenseFields, decodeUpload };
