const path = require('path');
const dotenv = require('dotenv');

dotenv.config({path: path.resolve(__dirname, '../../.env')});
dotenv.config({path: path.resolve(__dirname, '../../../../.env'), override: false});

const { pool } = require('../db');
const { cleanupExpiredChallenges } = require('../lib/mfa-store');

async function runMfaChallengeCleanup() {
  const deleted = await cleanupExpiredChallenges(pool);
  console.log(`[mfa-cleanup] removed ${deleted} expired or consumed challenges`);
  return deleted;
}

if (require.main === module) {
  runMfaChallengeCleanup()
    .then(() => pool.end())
    .then(() => process.exit(0))
    .catch(error => {
      console.error('[mfa-cleanup] failed', error);
      process.exit(1);
    });
}

module.exports = { runMfaChallengeCleanup };
