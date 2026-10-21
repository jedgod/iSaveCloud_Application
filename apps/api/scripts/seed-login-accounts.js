const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

require('dotenv').config({path: path.join(__dirname, '../.env')});

const {pool} = require('../src/db');
const {hashPassword} = require('../src/routes/auth');

const ACCOUNT_FILE = path.resolve(__dirname, '../../../users-sign-in-acct.txt');
const ROLES = new Map([
  ['admin', 'admin'],
  ['staff', 'staff'],
  ['users', 'user'],
]);

function parseAccounts(contents) {
  const accounts = new Map();
  let role = null;
  let account = {};

  function commitAccount() {
    if (!account.email && !account.password && !account.name) return;
    if (!role || !account.name || !account.email || !account.password) {
      throw new Error(`Incomplete account entry near ${account.email || account.name || 'unknown account'}`);
    }

    const email = account.email.toLowerCase();
    const existing = accounts.get(email);
    if (existing && (existing.password !== account.password || existing.role !== role)) {
      throw new Error(`Conflicting duplicate account entry for ${email}`);
    }

    accounts.set(email, {...account, email, role});
    account = {};
  }

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const sectionRole = ROLES.get(line.toLowerCase());
    if (sectionRole) {
      commitAccount();
      role = sectionRole;
      continue;
    }

    const field = line.match(/^(Name|Email|Password):\s*(.+)$/i);
    if (!field) continue;

    const key = field[1].toLowerCase();
    if (key === 'name' && account.name) commitAccount();
    account[key] = field[2].trim();
  }

  commitAccount();
  return [...accounts.values()];
}

async function seedLoginAccounts() {
  const contents = fs.readFileSync(ACCOUNT_FILE, 'utf8');
  const accounts = parseAccounts(contents);
  if (accounts.length === 0) {
    throw new Error(`No accounts found in ${ACCOUNT_FILE}`);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const account of accounts) {
      const passwordHash = await hashPassword(account.password);
      await client.query(
        `
          INSERT INTO users (
            id, email, name, full_name, password_hash, role,
            email_verified, subscription_status, account_deleted_at
          )
          VALUES ($1, $2, $3, $3, $4, $5, true, 'active', NULL)
          ON CONFLICT (email) DO UPDATE SET
            name = EXCLUDED.name,
            full_name = EXCLUDED.full_name,
            password_hash = EXCLUDED.password_hash,
            role = EXCLUDED.role,
            email_verified = true,
            account_deleted_at = NULL
        `,
        [`usr_${crypto.randomUUID()}`, account.email, account.name, passwordHash, account.role],
      );
    }
    await client.query('COMMIT');
    console.log(`Seeded ${accounts.length} unique login accounts.`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

seedLoginAccounts()
  .catch(error => {
    console.error(`Login account seed failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
