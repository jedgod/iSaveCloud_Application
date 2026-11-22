// Fail closed. The caller must provide a server-side authenticated principal and trusted risk engine.
const { PublicError } = require('../middleware/error-boundary');
function createRiskStepUp({ assess, verifyStepUp, audit, maxAgeMs = 5 * 60_000 }) {
  if (![assess, verifyStepUp, audit].every(x => typeof x === 'function')) throw new Error('Risk dependencies required');
  return function requireRiskStepUp(action) {
    return async (req, res, next) => {
      try {
        const userId = req.auth?.userId;
        const sessionId = req.auth?.sessionId;
        if (!userId || !sessionId) throw new PublicError('UNAUTHENTICATED');
        const decision = await assess({ userId, sessionId, action, ip: req.ip, userAgent: String(req.headers?.['user-agent'] || '') });
        // Missing, malformed, timed-out, or unknown decisions must not allow execution.
        if (!decision || !['allow','step_up','deny'].includes(decision.verdict)) throw new PublicError('SERVICE_UNAVAILABLE');
        if (decision.verdict === 'deny') throw new PublicError('FORBIDDEN');
        if (decision.verdict === 'step_up') {
          const proof = await verifyStepUp({ userId, sessionId, action, maxAgeMs: Number(decision.maxAgeMs) > 0 ? Number(decision.maxAgeMs) : maxAgeMs, req });
          if (proof !== true) throw new PublicError('STEP_UP_REQUIRED');
        }
        await audit({ userId, sessionId, action, verdict: decision.verdict, result: 'authorized' });
        next();
      } catch (err) { next(err instanceof PublicError ? err : new PublicError('SERVICE_UNAVAILABLE', {cause:err})); }
    };
  };
}
module.exports = { createRiskStepUp };
