'use strict';
// Pure helpers for the R6 enrollment certification harness (unit-tested in apps/api/test/r6-certification-helpers.unit.test.js).

/** SHA-256 digests (lowercase hex) of the signing certificates in `apksigner verify --print-certs` output. */
function parseDigests(apksignerOutput) {
  return [...String(apksignerOutput).matchAll(/certificate SHA-256 digest:\s*([0-9a-fA-F:]{64,95})/g)].map((m) => m[1].replace(/:/g, '').toLowerCase());
}

const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x));

/** Evidence files must never carry an authorization code, a bearer token, a PEM block or a private key. */
function sanitize(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, '<pem removed>')
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/g, 'Bearer <removed>')
    .replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, '<43-char value removed>') // authorization codes and base64url-sha256 values
    ; // certificate digests (64 hex) are public fingerprints and stay in full: the report must show which identity was tested
}

function check(name, ok, detail) { return { name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) }; }

module.exports = { parseDigests, sameSet, sanitize, check };
