import request from 'supertest';

describe('AI Intelligence API', () => {
  const baseUrl = process.env.API_TEST_URL || 'http://localhost:4000';

  it('summarizes text', async () => {
    const res = await request(baseUrl)
      .post('/ai/summarize')
      .send({ text: 'This is a long document about invoices and payment records.' });

    expect([200, 201]).toContain(res.status);
    expect(res.body).toBeDefined();
  });

  it('searches AI index', async () => {
    const res = await request(baseUrl).get('/ai/search?q=invoice');
    expect([200, 401, 403]).toContain(res.status);
  });
});
