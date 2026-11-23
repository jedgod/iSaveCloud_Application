'use strict';
/**
 * The request target a device signs is the EXTERNAL URL path + query it called. The server derives it only from what Express
 * received (req.originalUrl) plus a fixed, configured prefix for a proxy that strips one. It never reads X-Forwarded-*,
 * X-Original-URL or similar client-controlled headers, and it refuses ambiguous paths that a proxy and the app could read differently.
 */
const fail = (status, code, message) => Object.assign(new Error(message || code), { status, code });
const PREFIX = /^(\/(?!\.\.?(?:\/|$))[A-Za-z0-9._~-]+)*$/; // no '.' or '..' segments

function externalTarget(req, { prefix = process.env.R6_EXTERNAL_PATH_PREFIX || '' } = {}) {
  if (!PREFIX.test(prefix)) throw fail(500, 'DEVICE_PATH_CONFIG', 'R6_EXTERNAL_PATH_PREFIX is invalid');
  const url = String(req.originalUrl || '');
  const q = url.indexOf('?');
  const path = q === -1 ? url : url.slice(0, q);
  if (!path.startsWith('/') || /[\u0000-\u001f\u007f\\#]/.test(url) || path.includes('//')
    || /(^|\/)\.\.?(\/|$)/.test(path) || /%2e|%2f|%5c|%00/i.test(path)) {
    throw fail(400, 'DEVICE_PATH_AMBIGUOUS', 'The request path cannot be bound to a signature');
  }
  return prefix + url;
}

module.exports = { externalTarget };
