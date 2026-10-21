const crypto = require('crypto');
const {Router} = require('express');

const router = Router();

function fingerprint(value) {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 12);
}

router.get('/runtime-info', (_req, res) => {
  res.json({
    environment: process.env.APP_ENV || process.env.NODE_ENV || 'development',
    apiInstance: process.env.API_INSTANCE_NAME || 'isavecloud-api-local',
    databaseFingerprint: fingerprint(
      process.env.DATABASE_IDENTITY || process.env.DATABASE_URL || 'unknown',
    ),
    contractVersion: process.env.CONTRACT_VERSION || '2026.08.1',
  });
});

module.exports = router;