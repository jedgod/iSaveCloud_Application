// Use on routes BEFORE multer/busboy/body parsers where possible. Stream-count bytes, never trust Content-Length.
const { Transform } = require('node:stream');
const { PublicError } = require('../middleware/error-boundary');
const DEFAULT_LIMITS = Object.freeze({ image: 10 * 1024 * 1024, evidence: 25 * 1024 * 1024, backupChunk: 8 * 1024 * 1024 });
function requireContentLengthWithin(maxBytes) {
  return (req,res,next) => {
    const raw = req.headers['content-length'];
    if (raw !== undefined && (!/^\d+$/.test(String(raw)) || Number(raw) > maxBytes)) return next(new PublicError('PAYLOAD_TOO_LARGE'));
    next();
  };
}
function byteLimitTransform(maxBytes) {
  let total = 0;
  return new Transform({
    transform(chunk,enc,cb) {
      total += chunk.length;
      if (total > maxBytes) return cb(new PublicError('PAYLOAD_TOO_LARGE'));
      cb(null,chunk);
    }
  });
}
// For multipart parsers: set fileSize and files/parts limits AND abort/discard partial files on limit events.
function multerLimits(kind='evidence') {
  const max = DEFAULT_LIMITS[kind]; if (!max) throw new Error('Unknown upload kind');
  return { fileSize: max, files: 1, fields: 8, parts: 9, fieldSize: 16 * 1024 };
}
module.exports = { DEFAULT_LIMITS, requireContentLengthWithin, byteLimitTransform, multerLimits };
