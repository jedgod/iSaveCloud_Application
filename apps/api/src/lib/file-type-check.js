'use strict';
// Content-based file type detection for secure files. The client-declared MIME type and the file extension are never trusted:
// the type is derived from the leading bytes and must be on the allowlist; the declared type must agree with it.

const OFFICE_ZIP_EXTENSIONS = new Map([
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
]);
const OLE_EXTENSIONS = new Map([
  ['doc', 'application/msword'],
  ['xls', 'application/vnd.ms-excel'],
  ['ppt', 'application/vnd.ms-powerpoint'],
]);

// Types that may be rendered inline by a browser without executing active content. Everything else is served as a download.
const INLINE_SAFE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const startsWith = (bytes, signature, offset = 0) => signature.every((b, i) => bytes[offset + i] === b);

function extensionOf(name) {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
  return match ? match[1].toLowerCase() : '';
}

function looksLikePlainText(bytes) {
  if (!bytes.length) return false;
  for (const byte of bytes) {
    if (byte === 0) return false; // NUL: binary
    if (byte < 9 || (byte > 13 && byte < 32)) return false; // other control characters
  }
  try {
    new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** @returns {{mime: string, inlineSafe: boolean} | null} null when the content is not an allowed type */
function detectFileType(bytes, fileName) {
  if (!bytes || bytes.length < 4) return null;
  const ext = extensionOf(fileName);
  let mime = null;

  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) mime = 'application/pdf';
  else if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) mime = 'image/png';
  else if (startsWith(bytes, [0xff, 0xd8, 0xff])) mime = 'image/jpeg';
  else if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) mime = 'image/gif';
  else if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) mime = 'image/webp';
  else if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) && OFFICE_ZIP_EXTENSIONS.has(ext)) mime = OFFICE_ZIP_EXTENSIONS.get(ext);
  else if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && OLE_EXTENSIONS.has(ext)) mime = OLE_EXTENSIONS.get(ext);
  else if ((ext === 'txt' || ext === 'csv') && looksLikePlainText(bytes.subarray(0, 8192))) mime = ext === 'csv' ? 'text/csv' : 'text/plain';

  return mime ? {mime, inlineSafe: INLINE_SAFE.has(mime)} : null;
}

function canonicalMime(value) {
  const mime = String(value || '').toLowerCase().split(';')[0].trim();
  return mime === 'image/jpg' ? 'image/jpeg' : mime;
}

/** The declared type may be absent or generic, but it must never contradict the detected one. */
function declaredMimeAgrees(declared, detected) {
  const mime = canonicalMime(declared);
  return !mime || mime === 'application/octet-stream' || mime === detected;
}

/** Decodes only enough base64 to sniff the type (no need to decode a 15 MB payload twice). */
function sniffBase64(normalizedBase64, byteCount = 8192) {
  const chars = Math.ceil((byteCount * 4) / 3 / 4) * 4;
  return Buffer.from(String(normalizedBase64).slice(0, chars), 'base64');
}

module.exports = {INLINE_SAFE, canonicalMime, declaredMimeAgrees, detectFileType, sniffBase64};
