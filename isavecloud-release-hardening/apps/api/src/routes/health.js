const express = require('express');
function createHealthRouter({ pool, checkDependencies, expectedSchemaVersion }) {
  const r = express.Router();
  r.get('/health/live', (_req,res) => res.status(200).set('Cache-Control','no-store').json({status:'alive'}));
  r.get('/health/ready', async (_req,res) => {
    try {
      const timeout = new Promise((_,reject) => setTimeout(() => reject(new Error('readiness timeout')), 2000));
      await Promise.race([(async () => {
        await pool.query('SELECT 1');
        if (checkDependencies) await checkDependencies({ expectedSchemaVersion });
      })(),timeout]);
      return res.status(200).set('Cache-Control','no-store').json({status:'ready'});
    } catch (_e) { return res.status(503).set('Cache-Control','no-store').json({status:'not_ready'}); }
  });
  return r;
}
module.exports = { createHealthRouter };
