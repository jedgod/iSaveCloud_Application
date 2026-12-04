// Express 4/5 compatible, attach after all routes. Never serialize thrown errors.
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
    super(code); this.code = SAFE[code] ? code : 'INTERNAL_ERROR';
    this.status = SAFE[this.code][0]; this.isPublicError = true;
    this.cause = options.cause;
  }
}
function errorBoundary(logger = console) {
  return (err, req, res, next) => {
    if (res.headersSent) return next(err);
    const requestId = String(req.id || req.headers['x-request-id'] || crypto.randomUUID()).slice(0, 100);
    let code = err instanceof PublicError ? err.code : 'INTERNAL_ERROR';
    if (err?.type === 'entity.too.large' || err?.code === 'LIMIT_FILE_SIZE' || err?.code === 'LIMIT_PART_COUNT') code = 'PAYLOAD_TOO_LARGE';
    if (err?.type === 'entity.parse.failed') code = 'VALIDATION_FAILED';
    const [status, message] = SAFE[code];
    logger.error?.({ requestId, code, status, err }, 'HTTP request failed'); // protect log sink; never log authorization headers or raw request bodies
    res.status(status).set('Cache-Control','no-store').json({ error: { code, message, requestId } });
  };
}
function notFound(req,res,next) { next(new PublicError('NOT_FOUND')); }
module.exports = { PublicError, errorBoundary, notFound, SAFE };
