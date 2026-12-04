import {createStepUpFetch, type StepUpAnswer} from '../apps/web/lib/step-up-fetch';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
const ORIGIN = 'http://localhost:3810';

type Call = {url: string; method: string; body: any};

function harness(handler: (call: Call, index: number) => Response | Promise<Response>, answers: StepUpAnswer[]) {
  const calls: Call[] = [];
  const asked: Array<{needsMfa: boolean; previousError: string}> = [];
  const nativeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {url: String(input), method: init?.method || 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined};
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as typeof fetch;
  const queue = [...answers];
  const stepUpFetch = createStepUpFetch({
    nativeFetch,
    origin: ORIGIN,
    ask: async (needsMfa, previousError) => {
      asked.push({needsMfa, previousError});
      return queue.length ? (queue.shift() as StepUpAnswer) : null;
    },
  });
  return {calls, asked, stepUpFetch};
}

const refuse = (code = 'STEP_UP_REQUIRED') => json(403, {code});

describe('step-up fetch (browser behavior)', () => {
  test('retries a refused destructive request exactly once, after a successful reauthentication', async () => {
    let first = true;
    const h = harness(call => {
      if (call.url === '/api/auth/reauthenticate') return json(200, {ok: true});
      if (first) {
        first = false;
        return refuse();
      }
      return json(200, {deleted: true});
    }, [{password: 'pw', mfaCode: ''}]);

    const response = await h.stepUpFetch('/api/v1/devices/d1/wipe', {method: 'POST', body: JSON.stringify({a: 1})});
    expect(response.status).toBe(200);
    expect(h.calls.map(c => `${c.method} ${c.url}`)).toEqual(['POST /api/v1/devices/d1/wipe', 'POST /api/auth/reauthenticate', 'POST /api/v1/devices/d1/wipe']);
    expect(h.calls[1].body).toEqual({password: 'pw'}); // no mfaCode for a non-MFA account
    expect(h.asked).toEqual([{needsMfa: false, previousError: ''}]);
  });

  test('MFA refusal asks for the authenticator code and sends it', async () => {
    let first = true;
    const h = harness(call => {
      if (call.url === '/api/auth/reauthenticate') return json(200, {ok: true, method: 'MFA'});
      if (first) {
        first = false;
        return refuse('MFA_STEP_UP_REQUIRED');
      }
      return json(200, {});
    }, [{password: 'pw', mfaCode: '123456'}]);

    expect((await h.stepUpFetch('/api/v1/backups/b1', {method: 'DELETE'})).status).toBe(200);
    expect(h.asked[0].needsMfa).toBe(true);
    expect(h.calls[1].body).toEqual({password: 'pw', mfaCode: '123456'});
  });

  test('cancelling sends nothing and returns the original refusal', async () => {
    const h = harness(() => refuse(), [null]);
    const response = await h.stepUpFetch('/api/v1/devices/d1', {method: 'DELETE'});
    expect(response.status).toBe(403);
    expect(h.calls).toHaveLength(1);
  });

  test('a wrong password is retried at most three times, and the destructive request is never replayed', async () => {
    const h = harness(call => (call.url === '/api/auth/reauthenticate' ? json(401, {error: 'Incorrect password'}) : refuse()), [
      {password: 'a', mfaCode: ''},
      {password: 'b', mfaCode: ''},
      {password: 'c', mfaCode: ''},
      {password: 'd', mfaCode: ''},
    ]);
    const response = await h.stepUpFetch('/api/v1/devices/d1/wipe', {method: 'POST'});
    expect(response.status).toBe(403);
    expect(h.calls.filter(c => c.url === '/api/auth/reauthenticate')).toHaveLength(3);
    expect(h.calls.filter(c => c.url.includes('/wipe'))).toHaveLength(1);
    expect(h.asked[1].previousError).toBe('Incorrect password or code.');
  });

  test('MFA_REQUIRED from reauthenticate switches the prompt to ask for the code', async () => {
    let wipes = 0;
    let reauths = 0;
    const h = harness(call => {
      if (call.url === '/api/auth/reauthenticate') {
        reauths += 1;
        return reauths === 1 ? json(403, {code: 'MFA_REQUIRED'}) : json(200, {ok: true});
      }
      wipes += 1;
      return wipes === 1 ? refuse() : json(200, {});
    }, [
      {password: 'pw', mfaCode: ''},
      {password: 'pw', mfaCode: '654321'},
    ]);
    expect((await h.stepUpFetch('/api/v1/devices/d1/wipe', {method: 'POST'})).status).toBe(200);
    expect(h.asked.map(a => a.needsMfa)).toEqual([false, true]);
  });

  test('only one retry: if the server still refuses, the refusal is returned and there is no loop', async () => {
    const h = harness(call => (call.url === '/api/auth/reauthenticate' ? json(200, {ok: true}) : refuse()), [{password: 'pw', mfaCode: ''}]);
    const response = await h.stepUpFetch('/api/v1/devices/d1/wipe', {method: 'POST'});
    expect(response.status).toBe(403);
    expect(h.calls.filter(c => c.url.includes('/wipe'))).toHaveLength(2);
    expect(h.asked).toHaveLength(1);
  });

  test('concurrent refusals share one prompt and each request is retried once', async () => {
    const seen = new Set<string>();
    const h = harness(call => {
      if (call.url === '/api/auth/reauthenticate') return json(200, {ok: true});
      if (!seen.has(call.url)) {
        seen.add(call.url);
        return refuse();
      }
      return json(200, {});
    }, [{password: 'pw', mfaCode: ''}]);
    const [a, b] = await Promise.all([h.stepUpFetch('/api/v1/backups/1', {method: 'DELETE'}), h.stepUpFetch('/api/v1/backups/2', {method: 'DELETE'})]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(h.asked).toHaveLength(1);
    expect(h.calls.filter(c => c.url === '/api/auth/reauthenticate')).toHaveLength(1);
  });

  test.each([
    ['a different 403', '/api/v1/devices/d1/wipe', json(403, {code: 'FORBIDDEN'})],
    ['a 403 without JSON', '/api/v1/devices/d1/wipe', new Response('nope', {status: 403})],
    ['auth endpoints', '/api/auth/login', refuse()],
    ['a non-API URL', '/somewhere/else', refuse()],
    ['a cross-origin URL', 'https://evil.example/api/v1/x', refuse()],
    ['a server error', '/api/v1/devices/d1/wipe', json(500, {code: 'STEP_UP_REQUIRED'})],
  ])('does not prompt or retry for %s', async (_name, url, response) => {
    const h = harness(() => response.clone(), [{password: 'pw', mfaCode: ''}]);
    const result = await h.stepUpFetch(url, {method: 'POST'});
    expect(result.status).toBe(response.status);
    expect(h.calls).toHaveLength(1);
    expect(h.asked).toHaveLength(0);
  });

  test('absolute same-origin API URLs are handled like relative ones', async () => {
    let first = true;
    const h = harness(call => {
      if (call.url === '/api/auth/reauthenticate') return json(200, {ok: true});
      if (first) {
        first = false;
        return refuse();
      }
      return json(200, {});
    }, [{password: 'pw', mfaCode: ''}]);
    expect((await h.stepUpFetch(`${ORIGIN}/api/v1/secure-files/f1`, {method: 'DELETE'})).status).toBe(200);
  });
});
