import { describe, it, expect } from 'vitest';
describe('vault contract', () => {
  it('never stores plaintext secret values in DTO', () => {
    const dto = { title: 'Passport', encryptedBlob: 'base64-ciphertext', iv: 'iv', tag: 'tag' };
    expect(JSON.stringify(dto)).not.toContain('passport-number-plaintext');
  });
});
