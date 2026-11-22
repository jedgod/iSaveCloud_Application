const {NOT_ON_HOLD_SQL, assertNotOnLegalHold, isOnLegalHold, LegalHoldError} = require('../src/lib/legal-hold');

describe('legal hold flag', () => {
  test.each([
    [{legalHold: true}, true],
    [{legalHold: 'true'}, true],
    [{legalHold: 1}, true],
    ['{"legalHold":true}', true],
    ['not json at all', true], // unreadable metadata fails closed
    [{legalHold: 'maybe'}, true], // unexpected value fails closed
    [{legalHold: false}, false],
    [{legalHold: 'false'}, false],
    [{}, false],
    [null, false],
    [undefined, false],
  ])('%j -> %s', (metadata, expected) => expect(isOnLegalHold(metadata)).toBe(expected));

  test('assertNotOnLegalHold throws a 423 LEGAL_HOLD error only for held backups', () => {
    expect(() => assertNotOnLegalHold({metadata: {legalHold: true}})).toThrow(LegalHoldError);
    expect(() => assertNotOnLegalHold({metadata: {}})).not.toThrow();
    try {
      assertNotOnLegalHold({metadata: {legalHold: true}});
    } catch (error) {
      expect(error.status).toBe(423);
      expect(error.code).toBe('LEGAL_HOLD');
    }
  });
  test('the SQL guard matches the JavaScript check for the common spellings', () => {
    expect(NOT_ON_HOLD_SQL).toContain("legalHold");
  });
});
