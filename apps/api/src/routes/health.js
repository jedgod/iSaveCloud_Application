const { Router } = require('express');

const router = Router();

router.get('/health', async (_req, res) => {
  res.status(200).json({
    ok: true,
    service: 'isavecloud-backup-restore-api',
    version: '6.0.0',
  });
});

module.exports = router;
