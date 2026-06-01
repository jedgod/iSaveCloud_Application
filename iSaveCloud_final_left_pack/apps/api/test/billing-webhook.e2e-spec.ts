import request from 'supertest';

describe('Billing webhook', () => {
  it('rejects unsigned webhook payloads', async () => {
    await request('http://localhost:4000').post('/billing/webhook').send({ type: 'test' }).expect(400);
  });
});
