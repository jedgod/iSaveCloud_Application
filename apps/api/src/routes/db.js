const { Router } = require('express');
const { pool } = require('../db');

const router = Router();

router.get('/db-check', async (_req, res) => {
  try {
    const result = await pool.query('SELECT NOW() AS now');
    res.status(200).json({
      ok: true,
      now: result.rows[0].now,
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

module.exports = router;
