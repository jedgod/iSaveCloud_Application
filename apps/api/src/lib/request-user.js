const { verifyAccessToken } = require('../middleware/auth');

function readHeader(req, name) {
  if (!req) return '';
  const headerValue = typeof req.header === 'function' ? req.header(name) : req.headers?.[name];
  return String(headerValue || '').trim();
}

function getVerifiedUserId(req) {
  const authUserId = String(req?.auth?.userId || '').trim();
  if (authUserId) {
    return authUserId;
  }

  const authHeader = readHeader(req, 'authorization');
  if (!authHeader.startsWith('Bearer ')) {
    return '';
  }

  try {
    const decoded = verifyAccessToken(authHeader.slice('Bearer '.length));
    return decoded?.sub != null ? String(decoded.sub).trim() : '';
  } catch {
    return '';
  }
}

function resolveUserId(req, options = {}) {
  const { body = null, fallback = 'local-user', allowUnverifiedSources = false } = options;

  const verifiedUserId = getVerifiedUserId(req);
  if (verifiedUserId) {
    return verifiedUserId;
  }

  if (!allowUnverifiedSources) {
    return fallback;
  }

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

  return fallback;
}

module.exports = {
  resolveUserId,
};
