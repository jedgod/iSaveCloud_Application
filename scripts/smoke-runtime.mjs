#!/usr/bin/env node

import {randomBytes} from 'node:crypto';

// This suite creates accounts and makes authenticated requests. Never default to a developer's running services.
if (process.env.ISAVECLOUD_DISPOSABLE_TARGET_CONFIRMED !== 'YES' || !process.env.API_BASE || !process.env.WEB_BASE || (process.env.ISAVECLOUD_TEST_INSTANCE_ID || '').length < 32) {
  console.error('Refused: supply explicit API_BASE and WEB_BASE for isolated test services and ISAVECLOUD_DISPOSABLE_TARGET_CONFIRMED=YES.');
  process.exit(2);
}
const API_BASE = process.env.API_BASE;
const WEB_BASE = process.env.WEB_BASE;
const password = `Smoke!${randomBytes(24).toString('base64url')}Aa1`;
const email = `smoke${Math.floor(Math.random() * 1e9)}@example.com`;

function clip(value, max = 140) {
  return String(value || '').replace(/\s+/g, ' ').slice(0, max);
}

async function run() {
  const response = await fetch(`${API_BASE}/health/test-target`, {headers:{'X-ISave-Test-Instance':process.env.ISAVECLOUD_TEST_INSTANCE_ID},signal:AbortSignal.timeout(5000)});
  const target = await response.json().catch(() => ({}));
  if (!response.ok || target.disposable !== true || target.instanceId !== process.env.ISAVECLOUD_TEST_INSTANCE_ID) throw new Error('Refused: API is not the explicitly identified disposable test instance. No mutating requests were sent.');
  const rows = [];
  const add = (name, status, expect, detail = '') => {
    const pass = Array.isArray(expect) ? expect.includes(status) : status === expect;
    rows.push({name, status, pass, detail: clip(detail)});
    return pass;
  };

  async function request(name, url, options, expect) {
    try {
      const res = await fetch(url, options);
      const text = await res.text().catch(() => '');
      add(name, res.status, expect, 'Response body omitted to protect credentials and tokens.');
      return {ok: true, status: res.status, text};
    } catch (error) {
      add(name, 0, expect, String(error));
      return {ok: false, status: 0, text: String(error)};
    }
  }

  await request('api-health', `${API_BASE}/health`, {method: 'GET'}, [200]);
  await request('api-ocr-unauth', `${API_BASE}/api/ocr/extract-id`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({documentType: 'Passport'}),
  }, [401]);
  await request('api-devices-unauth', `${API_BASE}/api/devices`, {method: 'GET'}, [401]);

  await request('apiv1-ocr-unauth', `${API_BASE}/api/v1/ocr/extract-id`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({documentType: 'Passport'}),
  }, [401]);
  await request('apiv1-devices-unauth', `${API_BASE}/api/v1/devices`, {method: 'GET'}, [401]);

  await request('api-register', `${API_BASE}/api/auth/register`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({email, password, fullName: 'Smoke Runtime'}),
  }, [200, 201]);

  const login = await request('api-login', `${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({email, password}),
  }, [200]);

  let token = '';
  if (login.status === 200) {
    try {
      const body = JSON.parse(login.text);
      token = String(body.accessToken || body.token || '');
    } catch {
      token = '';
    }
  }

  if (!token) {
    add('api-token-acquisition', 0, [1], 'Missing accessToken/token in login response');
  } else {
    await request('api-devices-auth', `${API_BASE}/api/devices`, {
      method: 'GET',
      headers: {authorization: `Bearer ${token}`},
    }, [200]);

    await request('api-ocr-auth-validator', `${API_BASE}/api/ocr/extract-id`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({documentType: 'Passport'}),
    }, [400, 503]);

    await request('api-backup-auth-gated', `${API_BASE}/api/backups/upload-sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({deviceId: 'missing', files: [], clientWrappedKey: 'abc'}),
    }, [400, 402, 403, 404, 409, 413]);

    await request('apiv1-devices-auth', `${API_BASE}/api/v1/devices`, {
      method: 'GET',
      headers: {authorization: `Bearer ${token}`},
    }, [200]);

    await request('apiv1-ocr-auth-validator', `${API_BASE}/api/v1/ocr/extract-id`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({documentType: 'Passport'}),
    }, [400, 503]);
  }

  await request('web-health', `${WEB_BASE}/`, {method: 'GET'}, [200]);
  await request('web-api-me-unauth', `${WEB_BASE}/api/me/entitlements`, {method: 'GET'}, [401]);
  await request('web-api-login-invalid', `${WEB_BASE}/api/auth/login`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({email: 'invalid@example.com', password: 'WrongPass1!'}),
  }, [401]);

  const failed = rows.filter(row => !row.pass);

  console.log('SMOKE_RUNTIME_RESULTS');
  for (const row of rows) {
    console.log(`${row.name}|${row.status}|${row.pass ? 'PASS' : 'FAIL'}|${row.detail}`);
  }

  if (failed.length) {
    process.exitCode = 1;
  }
}

run().catch(error => {
  console.error('smoke-runtime fatal:', error);
  process.exitCode = 1;
});
