'use strict';
const {
  extractCandidates, findIdentifiers, luhnValid, maskIdentifier, receiptFingerprint, triageReceipt, validateAnalysisResult, validateConfirmation,
} = require('../src/receipts/analysis');

const NOW = new Date('2026-12-05T12:00:00Z');
const TEXT = [
  'Northside Electronics',
  'Receipt #: A-10042',
  'Date: 2026-11-28',
  'Phone X 128GB  IMEI: 490154203237518',
  'S/N: C02XK1ABJG5J',
  'Subtotal: $999.00',
  'Tax: $79.92',
  'Total: $1,078.92',
  'VISA ending in 4242',
].join('\n');

describe('candidate extraction', () => {
  test('reads merchant, date, amounts, currency, receipt number and card last four', () => {
    expect(extractCandidates(TEXT)).toEqual({
      merchantName: 'Northside Electronics', purchaseDate: '2026-11-28', currency: 'USD',
      subtotal: 999, tax: 79.92, totalAmount: 1078.92, invoiceNumber: 'A10042', paymentLast4: '4242',
    });
  });

  test('missing values are null, never guessed', () => {
    const c = extractCandidates('Just a note\nno numbers here');
    expect(c.purchaseDate).toBeNull();
    expect(c.totalAmount).toBeNull();
    expect(c.paymentLast4).toBeNull();
  });
});

describe('identifiers', () => {
  test('only Luhn-valid 15-digit IMEIs are accepted; serials are read from labels', () => {
    expect(luhnValid('490154203237518')).toBe(true);
    expect(luhnValid('490154203237519')).toBe(false);
    const found = findIdentifiers(`${TEXT}\nIMEI 490154203237519`);
    expect(found.imeis).toEqual(['490154203237518']);
    expect(found.serials).toEqual(['C02XK1ABJG5J']);
  });

  test('masking keeps only the last four characters', () => {
    expect(maskIdentifier('490154203237518')).toBe('********7518');
    expect(maskIdentifier('123')).toBe('****');
  });
});

describe('owner confirmation', () => {
  test('normalizes the fields the owner confirms', () => {
    const c = validateConfirmation({merchantName: ' Northside ', purchaseDate: '2026-11-28', totalAmount: '1078.9', currency: 'usd', warrantyUntil: '2027-11-28'}, NOW);
    expect(c.fields).toMatchObject({merchantName: 'Northside', purchaseDate: '2026-11-28', totalAmount: '1078.90', currency: 'USD'});
    expect(c.warrantyUntil).toBe('2027-11-28');
    expect(c.documentType).toBe('PURCHASE_RECEIPT');
  });

  test.each([
    [{purchaseDate: '2026-11-28', totalAmount: 1}, /Merchant/],
    [{merchantName: 'x', purchaseDate: '2026-13-40', totalAmount: 1}, /Purchase date/],
    [{merchantName: 'x', purchaseDate: '2027-06-01', totalAmount: 1}, /future/],
    [{merchantName: 'x', purchaseDate: '2026-11-28', totalAmount: -5}, /total/],
    [{merchantName: 'x', purchaseDate: '2026-11-28', totalAmount: 1, currency: 'dollars'}, /ISO 4217/],
    [{merchantName: 'x', purchaseDate: '2026-11-28', totalAmount: 1, paymentLast4: '4242424242424242'}, /last four/],
    [{merchantName: 'x', purchaseDate: '2026-11-28', totalAmount: 1, returnUntil: '2026-11-01'}, /before the purchase date/],
    [{merchantName: 'x', purchaseDate: '2026-11-28', totalAmount: 1, documentType: 'DEED'}, /document type/],
  ])('rejects %j', (input, message) => {
    expect(() => validateConfirmation(input, NOW)).toThrow(message);
    try { validateConfirmation(input, NOW); } catch (error) { expect(error.statusCode).toBe(400); }
  });
});

describe('fingerprint', () => {
  test('is stable under formatting differences and null without the key fields', () => {
    const a = receiptFingerprint({merchantName: 'Northside Electronics', purchaseDate: '2026-11-28', totalAmount: '1078.92', currency: 'USD', invoiceNumber: 'A-10042'});
    const b = receiptFingerprint({merchantName: 'NORTHSIDE  electronics', purchaseDate: '2026-11-28', totalAmount: 1078.92, currency: 'usd', invoiceNumber: 'a10042'});
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(b).toBe(a);
    expect(receiptFingerprint({merchantName: 'Northside', purchaseDate: '2026-11-28'})).toBeNull();
  });
});

describe('triage', () => {
  const fields = extractCandidates(TEXT);

  test('a consistent receipt has no findings, only limitations, and is schema-valid', () => {
    const result = validateAnalysisResult(triageReceipt({fields, text: TEXT, extractionStatus: 'EXTRACTED', now: NOW}));
    expect(result.findings).toEqual([]);
    expect(result.requiresHumanReview).toBe(false);
    expect(result.limitations.join(' ')).toMatch(/cannot|No check/);
  });

  test('arithmetic mismatch, future date and duplicates are findings with evidence references', () => {
    const result = validateAnalysisResult(triageReceipt({
      fields: {...fields, totalAmount: 1200, purchaseDate: '2027-01-15'}, text: TEXT, extractionStatus: 'EXTRACTED', nearDuplicate: true, now: NOW,
    }));
    expect(result.findings.map((f) => f.category).sort()).toEqual(['DUPLICATE', 'INCONSISTENCY', 'INCONSISTENCY']);
    for (const f of result.findings) expect(f.evidenceReferences.length).toBeGreaterThan(0);
    expect(result.requiresHumanReview).toBe(true);
  });

  test('an image without OCR says so and asks for the details', () => {
    const result = triageReceipt({fields: {}, text: '', extractionStatus: 'OCR_UNAVAILABLE', now: NOW});
    expect(result.classification).toBe('PURCHASE_RECEIPT');
    expect(result.findings.filter((f) => f.category === 'MISSING_INFORMATION')).toHaveLength(3);
    expect(result.limitations[0]).toMatch(/no OCR provider/);
  });

  test('no finding wording ever claims fraud, forgery or a device action', () => {
    const outputs = [
      triageReceipt({fields, text: TEXT, extractionStatus: 'EXTRACTED', exactDuplicate: true, nearDuplicate: true, now: NOW}),
      triageReceipt({fields: {subtotal: -1, tax: 0, totalAmount: 5}, text: 'x', extractionStatus: 'NO_TEXT', now: NOW}),
    ];
    for (const output of outputs) expect(() => validateAnalysisResult(output)).not.toThrow();
  });
});

describe('analysis output validation', () => {
  const base = {classification: 'PURCHASE_RECEIPT', limitations: [], requiresHumanReview: true};
  const f = (over) => ({category: 'POSSIBLE_EDIT', severity: 'MEDIUM', explanation: 'Text alignment differs on the total line.', evidenceReferences: ['page:1'], confidence: 0.4, ...over});

  test.each([
    ['fraud claim', f({explanation: 'This receipt is fraudulent.'})],
    ['forgery claim', f({explanation: 'Likely forged.'})],
    ['device action', f({explanation: 'Lock the device now.'})],
    ['no evidence reference', f({evidenceReferences: []})],
    ['unknown category', f({category: 'OWNERSHIP_PROOF'})],
    ['confidence out of range', f({confidence: 1.5})],
  ])('rejects %s', (_label, finding) => {
    expect(() => validateAnalysisResult({...base, findings: [finding]})).toThrow(/rejected/);
  });

  test('rejects an unknown classification and accepts a well-formed finding', () => {
    expect(() => validateAnalysisResult({...base, classification: 'PROOF_OF_OWNERSHIP', findings: []})).toThrow(/classification/);
    expect(validateAnalysisResult({...base, findings: [f()]}).findings).toHaveLength(1);
  });
});
