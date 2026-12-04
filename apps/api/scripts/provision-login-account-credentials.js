const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

require('dotenv').config({path: path.join(__dirname, '../.env')});

const ACCOUNT_FILE = path.resolve(__dirname, '../../../users-sign-in-acct.txt');
const API_BASE_URL = String(process.env.ACCOUNT_PROVISION_API_URL || 'http://127.0.0.1:4111/api').replace(/\/$/, '');
const SECTION_ROLES = new Map([
  ['admin', {key: 'admin', heading: 'ADMIN', label: 'Administrator'}],
  ['staff', {key: 'staff', heading: 'STAFF', label: 'Staff'}],
  ['users', {key: 'user', heading: 'USERS', label: 'User'}],
]);

function parseAccounts(contents) {
  const accounts = new Map();
  let role = null;
  let account = {};

  function commit() {
    if (!account.name && !account.email && !account.password) return;
    if (!role || !account.name || !account.email || !account.password) {
      throw new Error(`Incomplete account entry near ${account.email || account.name || 'unknown account'}`);
    }
    const email = account.email.toLowerCase();
    const existing = accounts.get(email);
    if (existing && (existing.password !== account.password || existing.name !== account.name)) {
      throw new Error(`Conflicting duplicate account entry for ${email}`);
    }
    accounts.set(email, {...existing, ...account, email, role});
    account = {};
  }

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const section = SECTION_ROLES.get(line.toLowerCase());
    if (section) {
      commit();
      role = section;
      continue;
    }

    const field = line.match(/^(Name|Email|Password|PIN):\s*(.*)$/i);
    if (!field) continue;
    const key = field[1].toLowerCase();
    if (key === 'name' && account.name) commit();
    const value = field[2].trim();
    if (value) account[key] = value;
  }

  commit();
  return [...accounts.values()];
}

async function request(endpoint, options = {}) {
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `${endpoint} returned HTTP ${response.status}`);
  }
  return payload;
}

async function provision(account) {
  const login = await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({email: account.email, password: account.password}),
  });
  if (login.requiresMfa) {
    throw new Error(`MFA verification is required for ${account.email}; recovery credentials were not changed`);
  }
  if (!login.accessToken) {
    throw new Error(`Login did not return an access token for ${account.email}`);
  }

  const headers = {authorization: `Bearer ${login.accessToken}`};
  const suppliedPin = String(account.pin || '').replace(/\D/g, '');
  const recoveryPin = /^\d{6}$/.test(suppliedPin) ? suppliedPin : String(crypto.randomInt(100000, 1000000));
  await request('/onboarding/recovery-pin', {
    method: 'POST',
    headers,
    body: JSON.stringify({pin: recoveryPin}),
  });
  const secret = await request('/onboarding/recovery-secret', {
    method: 'POST',
    headers,
    body: '{}',
  });
  if (!secret.recoverySecret) {
    throw new Error(`Recovery-secret provisioning returned no secret for ${account.email}`);
  }
  await request('/onboarding/recovery-secret/viewed', {
    method: 'POST',
    headers,
    body: '{}',
  });

  return {
    ...account,
    recoveryPin,
    recoverySecret: secret.recoverySecret,
    mfaStatus: 'Disabled / not configured',
    biometricStatus: 'Device-specific; configure inside the mobile app',
  };
}

function formatAccountFile(accounts) {
  const lines = [
    'iSaveCloud Sign-In and Recovery Credentials',
    'PRIVATE: Do not commit, publish, email, or share this file.',
    `Last provisioned: ${new Date().toISOString()}`,
    '',
    'Sign-in URLs',
    'Web: http://localhost:3810/login',
    'Mobile: iSaveCloud native application',
    '',
    'Credential notes',
    '- Sign in with Email and Password.',
    '- Recovery PIN is the six-digit code used by recovery onboarding and sensitive recovery actions.',
    '- Recovery Secret is a one-time recovery credential. The value below replaces any previously issued secret.',
    '- MFA/TOTP is not a static passcode unless separately enrolled in an authenticator app.',
    '- Biometric credentials stay in the device secure store and cannot be copied into this file.',
    '',
  ];

  for (const section of SECTION_ROLES.values()) {
    const members = accounts.filter(account => account.role.key === section.key);
    if (members.length === 0) continue;
    lines.push(section.heading, '');
    members.forEach((account, index) => {
      lines.push(
        `Account ${index + 1}`,
        `Name: ${account.name}`,
        `Role: ${section.label}`,
        `Email: ${account.email}`,
        `Password: ${account.password}`,
        `PIN: ${account.recoveryPin.replace(/(\d{2})(?=\d)/g, '$1-')}`,
        `Recovery Secret: ${account.recoverySecret}`,
        `MFA/TOTP: ${account.mfaStatus}`,
        `Biometric Sign-In: ${account.biometricStatus}`,
        '',
      );
    });
  }

  return `${lines.join('\r\n').trimEnd()}\r\n`;
}

async function main() {
  const accounts = parseAccounts(fs.readFileSync(ACCOUNT_FILE, 'utf8'));
  if (accounts.length === 0) throw new Error('No login accounts were found');

  const provisioned = [];
  for (const account of accounts) {
    provisioned.push(await provision(account));
  }

  const temporaryFile = `${ACCOUNT_FILE}.tmp`;
  fs.writeFileSync(temporaryFile, formatAccountFile(provisioned), {encoding: 'utf8', mode: 0o600});
  fs.renameSync(temporaryFile, ACCOUNT_FILE);
  console.log(`Provisioned complete sign-in and recovery details for ${provisioned.length} accounts.`);
  console.log('Credential values were written to the private account file and were not printed.');
}

main().catch(error => {
  console.error(`Account credential provisioning failed: ${error.message}`);
  process.exitCode = 1;
});
