const crypto = require('crypto');
const { pool } = require('../db');

const STEP_UP_THRESHOLD = Number(process.env.RISK_SCORE_STEP_UP_THRESHOLD || 50);
const BLOCK_THRESHOLD = Number(process.env.RISK_SCORE_BLOCK_THRESHOLD || 85);

const weights = {
  NEW_DEVICE: Number(process.env.RISK_NEW_DEVICE_WEIGHT || 25),
  NEW_COUNTRY: Number(process.env.RISK_NEW_COUNTRY_WEIGHT || 30),
  NEW_IP: Number(process.env.RISK_NEW_IP_WEIGHT || 15),
  IMPOSSIBLE_TRAVEL: Number(process.env.RISK_IMPOSSIBLE_TRAVEL_WEIGHT || 40),
  FAILED_ATTEMPTS: Number(process.env.RISK_FAILED_ATTEMPTS_WEIGHT || 20),
};

function decide(score) {
  if (score >= BLOCK_THRESHOLD) return 'BLOCK';
  if (score >= STEP_UP_THRESHOLD) return 'STEP_UP';
  return 'ALLOW';
}

async function assessLoginRisk(client, { userId, sessionId = null, ipAddress, countryCode, deviceFingerprintHash, failedAttempts = 0, impossibleTravel = false }) {
  const reasons = [];
  let totalScore = 0;

  const previous = await client.query(
    `
      SELECT ip_address, country_code, device_fingerprint_hash
      FROM auth_risk_assessments
      WHERE user_id = $1
        AND decision = 'ALLOW'
      ORDER BY created_at DESC
      LIMIT 20
    `,
    [userId]
  );

  const knownDevices = new Set(previous.rows.map(row => row.device_fingerprint_hash).filter(Boolean));
  const knownIps = new Set(previous.rows.map(row => row.ip_address).filter(Boolean));
  const knownCountries = new Set(previous.rows.map(row => row.country_code).filter(Boolean));

  // A brand-new account has no history at all; treat that as neutral rather
  // than penalizing the very first login on every signal.
  const hasHistory = previous.rowCount > 0;

  if (hasHistory && deviceFingerprintHash && !knownDevices.has(deviceFingerprintHash)) {
    totalScore += weights.NEW_DEVICE;
    reasons.push('NEW_DEVICE');
  }

  if (hasHistory && ipAddress && !knownIps.has(ipAddress)) {
    totalScore += weights.NEW_IP;
    reasons.push('NEW_IP');
  }

  if (countryCode && knownCountries.size > 0 && !knownCountries.has(countryCode)) {
    totalScore += weights.NEW_COUNTRY;
    reasons.push('NEW_COUNTRY');
  }

  if (impossibleTravel) {
    totalScore += weights.IMPOSSIBLE_TRAVEL;
    reasons.push('IMPOSSIBLE_TRAVEL');
  }

  if (failedAttempts >= 3) {
    totalScore += weights.FAILED_ATTEMPTS;
    reasons.push('FAILED_ATTEMPTS');
  }

  const decision = decide(totalScore);

  await client.query(
    `
      INSERT INTO auth_risk_assessments (
        id, user_id, session_id, total_score, decision, reasons, ip_address, country_code, device_fingerprint_hash
      )
      VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)
    `,
    [crypto.randomUUID(), userId, sessionId, totalScore, decision, JSON.stringify(reasons), ipAddress, countryCode, deviceFingerprintHash]
  );

  return { totalScore, decision, reasons };
}

async function recordRiskEvent(client, { userId, sessionId = null, eventType, scoreDelta, metadata = {} }) {
  await client.query(
    `INSERT INTO auth_risk_events (id, user_id, session_id, event_type, score_delta, metadata_json) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [crypto.randomUUID(), userId, sessionId, eventType, scoreDelta, JSON.stringify(metadata)]
  );
}

module.exports = { assessLoginRisk, recordRiskEvent, STEP_UP_THRESHOLD, BLOCK_THRESHOLD };
