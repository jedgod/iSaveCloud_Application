'use strict';
// Public error handling. Clients only ever receive a fixed message, a stable code and a request id.
// The raw error (message, stack, SQL, paths) is logged server-side only. Never serialize a thrown error.
const crypto = require('node:crypto');

const SAFE = Object.freeze({
  VALIDATION_FAILED: [400, 'Request validation failed'],
  UNAUTHENTICATED: [401, 'Authentication required'],
  FORBIDDEN: [403, 'Access denied'],
  STEP_UP_REQUIRED: [403, 'Additional verification required'],
  NOT_FOUND: [404, 'Resource not found'],
  CONFLICT: [409, 'Request conflicts with current state'],
  PAYLOAD_TOO_LARGE: [413, 'Upload exceeds permitted size'],
  RATE_LIMITED: [429, 'Too many requests'],
  SERVICE_UNAVAILABLE: [503, 'Service temporarily unavailable'],
  INTERNAL_ERROR: [500, 'Internal server error'],
});

class PublicError extends Error {
  constructor(code, options = {}) {
    super(code);
    this.code = SAFE[code] ? code : 'INTERNAL_ERROR';
    this.status = SAFE[this.code][0];
    this.isPublicError = true;
    this.cause = options.cause;
  }
}

function requestId(req, res, next) {
  const supplied = String(req.headers['x-request-id'] || '');
  req.id = /^[A-Za-z0-9._-]{8,100}$/.test(supplied) ? supplied : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

function codeForStatus(status) {
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 503) return 'SERVICE_UNAVAILABLE';
  if (status >= 500) return 'INTERNAL_ERROR';
  return 'VALIDATION_FAILED';
}

// Route handlers across the API answer failures with res.status(500).json({error: error.message}). Rather than trust each of
// them, every 5xx JSON body that does not carry an explicit stable `code` is replaced by the fixed public message; the
// original body is logged server-side with the request id. 4xx bodies and 503 "temporarily unavailable" bodies are intentional
// client messages and pass through (503 handlers in this API return fixed text, and several rely on identical bodies to avoid
// account enumeration). Thrown errors always go through errorBoundary, which never forwards the message.
function sanitizeServerErrors(logger = console) {
  return (req, res, next) => {
    const json = res.json.bind(res);
    res.json = body => {
      if (res.statusCode >= 500 && res.statusCode !== 503 && !(body && typeof body === 'object' && typeof body.code === 'string' && body.code)) {
        const code = codeForStatus(res.statusCode);
        logger.error?.(`HTTP ${res.statusCode} response sanitized (request ${req.id}) for ${req.method} ${req.path}: ${typeof body?.error === 'string' ? body.error : 'non-string error'}`);
        res.set('Cache-Control', 'no-store');
        return json({error: SAFE[code][1], code, requestId: req.id});
      }
      return json(body);
    };
    next();
  };
}

function errorBoundary(logger = console) {
  return (err, req, res, next) => {
    if (res.headersSent) return next(err);
    const requestIdValue = String(req.id || req.headers['x-request-id'] || crypto.randomUUID()).slice(0, 100);
    let code = err instanceof PublicError ? err.code : 'INTERNAL_ERROR';
    if (err?.type === 'entity.too.large' || err?.code === 'LIMIT_FILE_SIZE' || err?.code === 'LIMIT_PART_COUNT') code = 'PAYLOAD_TOO_LARGE';
    if (err?.type === 'entity.parse.failed' || (code === 'INTERNAL_ERROR' && Number(err?.status || err?.statusCode) >= 400 && Number(err?.status || err?.statusCode) < 500 && err?.expose)) code = 'VALIDATION_FAILED';
    if (err?.name === 'MulterError' && code === 'INTERNAL_ERROR') code = 'VALIDATION_FAILED';
    if (err?.message === 'CORS origin denied') code = 'FORBIDDEN';
    const [status, message] = SAFE[code];
    // Log the real error for operators (never the request body or Authorization header).
    // Expected client-facing refusals (step-up required, forbidden, ...) are not operator errors; only log 5xx.
    if (status >= 500) logger.error?.(`HTTP request failed (request ${requestIdValue}, ${code}): ${err && err.stack ? err.stack : String(err)}`);
    res.status(status).set('Cache-Control', 'no-store').json({error: message, code, requestId: requestIdValue});
  };
}

function notFound(_req, _res, next) {
  next(new PublicError('NOT_FOUND'));
}

module.exports = {PublicError, SAFE, errorBoundary, notFound, requestId, sanitizeServerErrors};
