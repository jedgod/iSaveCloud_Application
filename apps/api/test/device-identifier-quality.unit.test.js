const {checkImei, checkSerial, checkEid, luhnValid, validateIdentifierQuality} = require('../src/lib/device-identifier-quality');

const withCheckDigit = (body14) => {
  for (let d = 0; d < 10; d += 1) if (luhnValid(`${body14}${d}`)) return `${body14}${d}`;
  throw new Error('no check digit');
};
const VALID_IMEI = withCheckDigit('35209900176148');

describe('IMEI', () => {
  it('accepts a real-shaped IMEI, with spaces or dashes, and an empty one', () => {
    expect(checkImei(VALID_IMEI)).toEqual({ok: true, normalized: VALID_IMEI});
    expect(checkImei(`${VALID_IMEI.slice(0, 2)}-${VALID_IMEI.slice(2, 8)}-${VALID_IMEI.slice(8, 14)}-${VALID_IMEI.slice(14)}`).ok).toBe(true);
    expect(checkImei(` ${VALID_IMEI.replace(/(\d{5})/g, '$1 ')} `).ok).toBe(true);
    expect(checkImei('')).toEqual({ok: true, normalized: ''});
    expect(checkImei(null).ok).toBe(true);
  });
  it('the well-known GSMA test IMEI passes Luhn', () => { expect(luhnValid('490154203237518')).toBe(true); });
  it('rejects a wrong check digit, wrong length, letters and placeholders', () => {
    const wrong = `${VALID_IMEI.slice(0, 14)}${(Number(VALID_IMEI[14]) + 1) % 10}`;
    expect(checkImei(wrong).ok).toBe(false);
    expect(checkImei('35209900176148').ok).toBe(false);
    expect(checkImei('3520990017614811').ok).toBe(false);
    expect(checkImei('35209900176148A').ok).toBe(false);
    expect(checkImei('000000000000000').ok).toBe(false);
    expect(checkImei('111111111111111').ok).toBe(false);
    expect(checkImei('N/A').ok).toBe(false);
  });
});

describe('serial number', () => {
  it('accepts ordinary serials of different brands and formats', () => {
    for (const serial of ['R58M30ABCDE', 'F2LXK0ABCDEF', 'SER1234567', 'c02xl1abjg5h', 'R9TT703HH0Y', '5CG1234XYZ']) expect(checkSerial(serial).ok).toBe(true);
  });
  it('treats punctuation and case as the same serial (so "ab-12 cd34" and "AB12CD34" collide as they should)', () => {
    expect(checkSerial('ab-12 cd34').normalized).toBe('AB12CD34');
  });
  it('rejects placeholder words, however they are written', () => {
    for (const bad of ['N/A', 'n.a.', 'unknown', 'Unavailable', 'NONE', 'null', 'To Be Filled By O.E.M.', 'Not Available', 'serial number', 'TBD', 'test', 'Default string']) {
      expect([bad, checkSerial(bad).ok]).toEqual([bad, false]);
    }
  });
  it('rejects too-short, repeated and plain-run values', () => {
    for (const bad of ['12345', 'ABCDE', '000000', '00000000', 'AAAAAAAA', '1111111111', '123456789', '987654321', '0123456789', 'ABCDEFGH']) expect([bad, checkSerial(bad).ok]).toEqual([bad, false]);
  });
  it('does not reject a serial that merely CONTAINS a run', () => {
    expect(checkSerial('SER1234567').ok).toBe(true);
    expect(checkSerial('X123456Y').ok).toBe(true);
  });
});

describe('EID', () => {
  it('needs 32 digits and not one repeated digit', () => {
    expect(checkEid('89049032000000000000000000000001').ok).toBe(true);
    expect(checkEid('8904903200000000000000000000000').ok).toBe(false);
    expect(checkEid('00000000000000000000000000000000').ok).toBe(false);
    expect(checkEid('').ok).toBe(true);
  });
});

describe('validateIdentifierQuality', () => {
  it('returns null for good input and for no identifiers at all', () => {
    expect(validateIdentifierQuality({imei: VALID_IMEI, serialNumber: 'R58M30ABCDE'})).toBeNull();
    expect(validateIdentifierQuality({})).toBeNull();
    expect(validateIdentifierQuality()).toBeNull();
  });
  it('names the problem, and refuses the same IMEI in both slots', () => {
    expect(validateIdentifierQuality({serialNumber: 'N/A'})).toMatch(/placeholder/);
    expect(validateIdentifierQuality({imei: '123456789012345'})).toMatch(/IMEI/);
    expect(validateIdentifierQuality({imei: VALID_IMEI, imei2: '12'})).toMatch(/^IMEI 2:/);
    expect(validateIdentifierQuality({imei: VALID_IMEI, imei2: VALID_IMEI})).toMatch(/different/);
  });
});
