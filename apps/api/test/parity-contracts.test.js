const request = require('supertest');
const {buildApp} = require('../src/index');
const {maskIdentifier} = require('../src/lib/identifier-mask');

describe('mobile and web parity contracts', () => {
  test('masks restricted identifiers while retaining the final four characters', () => {
    expect(maskIdentifier('359876543210123')).toBe('***********0123');
    expect(maskIdentifier('1234')).toBe('****');
    expect(maskIdentifier('')).toBeNull();
  });

  test('publishes runtime identity and contract version on both API prefixes', async () => {
    const app = buildApp();
    const [legacy, versioned] = await Promise.all([
      request(app).get('/api/runtime-info'),
      request(app).get('/api/v1/runtime-info'),
    ]);
    expect(legacy.status).toBe(200);
    expect(versioned.status).toBe(200);
    expect(versioned.body).toEqual(expect.objectContaining({
      environment: expect.any(String),
      apiInstance: expect.any(String),
      databaseFingerprint: expect.stringMatching(/^[a-f0-9]{12}$/),
      contractVersion: '2026.08.1',
    }));
  });
});