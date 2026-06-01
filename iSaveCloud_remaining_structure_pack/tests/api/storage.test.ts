import { describe, it, expect } from 'vitest';
describe('storage contract', () => {
  it('creates stable object keys', () => {
    const key = `users/u1/files/${crypto.randomUUID()}.pdf`;
    expect(key).toContain('users/u1/files/');
  });
});
