const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db');

const router = Router();

function createId() {
  return `cte_${crypto.randomBytes(10).toString('hex')}`;
}

router.post('/client-telemetry', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const attemptedEndpoints = Array.isArray(body.attemptedEndpoints) ? body.attemptedEndpoints : [];

  const payload = {
    id: createId(),
    category: String(body.category || 'UNKNOWN_CLIENT_EVENT').slice(0, 120),
    caseId: body.caseId ? String(body.caseId).slice(0, 120) : null,
    format: body.format ? String(body.format).slice(0, 20) : null,
    selectedEndpoint: body.selectedEndpoint ? String(body.selectedEndpoint).slice(0, 500) : null,
    attemptedEndpoints,
    userAgent: body.userAgent ? String(body.userAgent).slice(0, 500) : req.get('user-agent') || null,
    metadata: body,
  };

  try {
    await pool.query(
      `
        INSERT INTO client_telemetry_events (
          id,
          category,
          case_id,
          format,
          selected_endpoint,
          attempted_endpoints,
          user_agent,
          metadata
        )
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb)
      `,
      [
        payload.id,
        payload.category,
        payload.caseId,
        payload.format,
        payload.selectedEndpoint,
        JSON.stringify(payload.attemptedEndpoints),
        payload.userAgent,
        JSON.stringify(payload.metadata),
      ]
    );

    res.status(201).json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to record telemetry event' });
  }
});

module.exports = router;
