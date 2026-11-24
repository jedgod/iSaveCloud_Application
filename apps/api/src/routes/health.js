const {Router} = require('express');

// Liveness never touches dependencies. Readiness verifies the database (and the shared limiter when configured)
// and reports only ready / not_ready: no hostnames, versions, error text or secrets.
function createHealthRouter({pool, checkDependencies, timeoutMs = 2000} = {}) {
  const router = Router();

  router.get('/health', async (_req, res) => {
    res.status(200).json({ok: true, service: 'isavecloud-backup-restore-api', version: '6.0.0'});
  });

  router.get('/health/live', (_req, res) => {
    res.status(200).set('Cache-Control', 'no-store').json({status: 'alive'});
  });

  router.get('/health/ready', async (_req, res) => {
    let timer;
    try {
      const timeout = new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('readiness timeout')), timeoutMs);
      });
      await Promise.race([
        (async () => {
          const db = pool || require('../db').pool;
          await db.query('SELECT 1');
          if (process.env.NODE_ENV === 'production') {
            const state = await db.query("SELECT to_regclass('api_rate_limits') AS limiter");
            if (!state.rows[0]?.limiter) throw new Error('shared request protection unavailable');
          }
          if (checkDependencies) await checkDependencies();
        })(),
        timeout,
      ]);
      return res.status(200).set('Cache-Control', 'no-store').json({status: 'ready'});
    } catch (_error) {
      return res.status(503).set('Cache-Control', 'no-store').json({status: 'not_ready'});
    } finally {
      clearTimeout(timer);
    }
  });

  return router;
}

const router = createHealthRouter();
router.createHealthRouter = createHealthRouter;
module.exports = router;
