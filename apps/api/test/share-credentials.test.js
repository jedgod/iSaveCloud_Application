const {PASSCODE_ALPHABET, newPasscode, newShareCode} = require('../src/lib/share-credentials');

describe('share credentials', () => {
  test('share codes carry 128 bits and are unique', () => {
    const seen = new Set();
    for (let i = 0; i < 5000; i += 1) {
      const code = newShareCode();
      expect(code).toMatch(/^SHR-[0-9A-HJKMNP-TV-Z]{26}$/);
      seen.add(code);
    }
    expect(seen.size).toBe(5000);
  });
  test('passcodes are 12 characters from the unambiguous alphabet', () => {
    expect(PASSCODE_ALPHABET).toHaveLength(31);
    expect(PASSCODE_ALPHABET).not.toMatch(/[IO01]/);
    const seen = new Set();
    for (let i = 0; i < 5000; i += 1) {
      const passcode = newPasscode();
      expect(passcode).toMatch(new RegExp(`^[${PASSCODE_ALPHABET}]{12}$`));
      seen.add(passcode);
    }
    expect(seen.size).toBe(5000);
  });
  test('the old 40-bit and 24-bit formats are gone from the share routes', () => {
    const fs = require('fs');
    const path = require('path');
    for (const file of ['routes/secure-sharing.js', 'routes/secure-files.js', 'secure-sharing/secure-sharing.service.ts']) {
      const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
      expect(source).not.toMatch(/SHR-\$\{randomBytes/);
      expect(source).not.toMatch(/passcode\s*(=|\?\?|\|\|)[^;\n]*randomBytes\(3\)/);
    }
  });
});
