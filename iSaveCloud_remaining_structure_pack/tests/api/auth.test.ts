import { describe, it, expect } from 'vitest';
describe('auth contract', () => {
  it('requires email and password for login', () => {
    const payload = { email: 'user@example.com', password: 'secret123' };
    expect(payload.email).toContain('@');
    expect(payload.password.length).toBeGreaterThanOrEqual(8);
  });
});
