'use strict';
// A device's picture is never an arbitrary URL. The server resolves the representative image from the IDRIMS catalog by model (GET /devices/:id/image),
// and the only stored references allowed are this app's own bundled generic illustrations. Everything else (an external https URL, one with credentials or a
// port, a redirecting link, javascript:/data:/file:, a protocol-relative or malformed value) is dropped and the client falls back to the bundled illustration.
// Nothing here ever fetches a URL, so there is no request to redirect, no private or link-local destination to reach, and no credential to forward.
const ALLOWED = /^\/(?:devices\/generic-(?:phone|computer)\.svg|device-assets\/(?:android|iphone|tablet|laptop|desktop|unknown)\.svg)$/;

/** The reference if it is one of the bundled generic illustrations, otherwise null. */
function safeImageReference(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return ALLOWED.test(text) ? text : null;
}

module.exports = { safeImageReference, ALLOWED };
