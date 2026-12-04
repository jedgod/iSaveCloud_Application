const { Router } = require('express');
const { requireAuth } = require('../middleware/auth');
const { requireRecentAuthentication } = require('../lib/recent-auth');
const gate = require('../lib/police-report-gate');

// The PDF/JSON generators live in routes/recovery.js and sit behind `gate.policeReportGate`. This router only records the owner's
// explicit attestation (an earlier copy of the report generator here was unauthenticated and was removed; it was shadowed by the
// recovery router but would have become live if the mount order changed).
const router = Router();

router.post('/recovery-cases/:caseId/police-report/attest', requireAuth, requireRecentAuthentication, async (req, res, next) => {
  try {
    if (req.body?.accept !== true || req.body?.statementVersion !== gate.ATTESTATION_VERSION) {
      return res.status(400).json({ code: 'ATTESTATION_NOT_ACCEPTED', error: 'You must accept the current ownership statement.' });
    }
    const userId = req.auth.userId;
    const owned = await gate.loadOwnedCase(req.params.caseId, userId);
    if (!owned) return res.status(404).json({ error: 'Recovery case not found' });
    if (!gate.isVerified(owned)) {
      return res.status(409).json({ code: 'OWNERSHIP_NOT_VERIFIED', error: 'Device ownership must be verified before a police report can be produced.' });
    }
    await gate.audit(userId, owned.deviceId, 'POLICE_REPORT_OWNER_ATTESTED', 'INFO', {
      caseId: String(owned.id),
      statementVersion: gate.ATTESTATION_VERSION,
      statementSha256: gate.ATTESTATION_STATEMENT_SHA256,
      sessionId: req.auth.sessionId || null,
      ip: req.ip || null,
    });
    res.json({ attested: true, statementVersion: gate.ATTESTATION_VERSION, validForHours: gate.ATTESTATION_VALID_MS / 3600000 });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
