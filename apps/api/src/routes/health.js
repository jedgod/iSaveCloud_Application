const { Router } = require('express');

const router = Router();

router.get('/health', async (_req, res) => {
  res.status(200).json({
    ok: true,
    service: 'api',
  });
});

module.exports = router;
