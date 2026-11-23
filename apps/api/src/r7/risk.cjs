'use strict';
// Deterministic weighted signals. No ML in authorization. Device-reported telemetry is untrusted: it may raise risk but can
// never assert server-only facts (attestation failure, key revocation, replay), and cannot lower an existing score faster
// than the decay below.
const WEIGHTS = { attestationFailed: 60, keyRevoked: 90, simChanged: 25, unusualLocation: 15, rapidCommands: 20, rootReported: 30, sessionAnomaly: 35, agentReplay: 70 };
const DEVICE_REPORTABLE = new Set(['simChanged', 'unusualLocation', 'rootReported']);
const DECAY_POINTS_PER_HOUR = 10;

function scoreRisk(signals = {}) {
  let score = 0;
  const reasons = [];
  for (const [key, weight] of Object.entries(WEIGHTS)) {
    if (signals[key] === true) { score += weight; reasons.push(key); }
  }
  return { score: Math.min(100, score), level: score >= 80 ? 'critical' : score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low', reasons };
}

// Keeps only the signals a device is allowed to assert about itself.
function deviceSignals(input) {
  const out = {};
  for (const key of DEVICE_REPORTABLE) if (input && input[key] === true) out[key] = true;
  return out;
}

// Device self-reports use the worse of the fresh reading and the decayed previous score (so a chatty device that keeps reporting
// the same condition does not climb). Server-observed events ADD to the decayed score, so repeated replays escalate to review.
function combine(previousScore, elapsedMs, reportedScore, { additive = false } = {}) {
  const decayed = Math.max(0, previousScore - Math.floor((Math.max(0, elapsedMs) / 3600000) * DECAY_POINTS_PER_HOUR));
  return additive ? Math.min(100, decayed + reportedScore) : Math.max(reportedScore, decayed);
}

module.exports = { scoreRisk, deviceSignals, combine, WEIGHTS, DEVICE_REPORTABLE };
