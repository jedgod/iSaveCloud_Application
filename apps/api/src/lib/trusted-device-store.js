const crypto = require('crypto');
const { pool } = require('../db');

function hashInstallation(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

async function registerTrustedDevice({ userId, deviceId, installationId, publicName, platform, trustLevel = 'STANDARD' }) {
  const installationHash = hashInstallation(installationId);

  const result = await pool.query(
    `
      INSERT INTO trusted_devices (
        id, user_id, device_id, installation_hash, public_name, platform, trust_level, approved_at, last_seen_at
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())
      ON CONFLICT (user_id, installation_hash) WHERE revoked_at IS NULL
      DO UPDATE SET
        public_name = EXCLUDED.public_name,
        platform = EXCLUDED.platform,
        trust_level = EXCLUDED.trust_level,
        last_seen_at = NOW()
      RETURNING *
    `,
    [crypto.randomUUID(), userId, deviceId || null, installationHash, publicName, platform, trustLevel]
  );

  return result.rows[0];
}

async function revokeTrustedDevice(userId, trustedDeviceId) {
  const result = await pool.query(
    `
      UPDATE trusted_devices
      SET revoked_at = NOW()
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
      RETURNING id
    `,
    [trustedDeviceId, userId]
  );

  if (result.rowCount > 0) {
    await pool.query(`UPDATE push_mfa_devices SET enabled = FALSE, updated_at = NOW() WHERE trusted_device_id = $1`, [trustedDeviceId]);
  }

  return result.rowCount > 0;
}

async function findActiveTrustedDeviceByInstallation(userId, installationId) {
  const result = await pool.query(
    `SELECT * FROM trusted_devices WHERE user_id = $1 AND installation_hash = $2 AND revoked_at IS NULL LIMIT 1`,
    [userId, hashInstallation(installationId)]
  );
  return result.rows[0] || null;
}

module.exports = {
  hashInstallation,
  registerTrustedDevice,
  revokeTrustedDevice,
  findActiveTrustedDeviceByInstallation,
};
