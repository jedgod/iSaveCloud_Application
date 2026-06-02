const { verifyAccessToken } = require('../middleware/auth');

function readHeader(req, name) {
  if (!req) return '';
  const headerValue = typeof req.header === 'function' ? req.header(name) : req.headers?.[name];
  return String(headerValue || '').trim();
}

function resolveUserId(req, options = {}) {
  const { body = null, fallback = 'local-user' } = options;

  const headerUserId = readHeader(req, 'x-user-id');
  if (headerUserId && headerUserId !== 'local-user') {
    return headerUserId;
  }

  if (body && typeof body === 'object') {
    const bodyUserId = String(body.userId || '').trim();
    if (bodyUserId) {
      return bodyUserId;
    }
  }

  const queryUserId = String(req?.query?.userId || '').trim();
  if (queryUserId) {
    return queryUserId;
  }

  const authHeader = readHeader(req, 'authorization');
  if (authHeader.startsWith('Bearer ')) {
    try {
      const decoded = verifyAccessToken(authHeader.slice('Bearer '.length));
      if (decoded?.sub != null) {
        return String(decoded.sub).trim();
      }
    } catch {
      // Fall back to local user for legacy/dev flows.
    }
  }

  return fallback;
}

module.exports = {
  resolveUserId,
};
