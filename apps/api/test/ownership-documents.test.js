const {
  inspectOwnershipFile,
  registrationStatusForEvidence,
  suggestMetadata,
  validateConfirmedMetadata,
} = require('../src/services/ownership-documents');

describe('ownership document processing', () => {
  test('rejects a file that only claims to be a PDF', async () => {
    await expect(inspectOwnershipFile(Buffer.from('not a pdf'), 'application/pdf'))
      .rejects.toMatchObject({statusCode: 415});
  });

  test('requires valid receipt metadata and rejects future dates', () => {
    expect(() => validateConfirmedMetadata('PURCHASE_RECEIPT', {
      merchantName: '',
      purchaseDate: '2026-01-01',
    })).toThrow('Merchant name is required.');

    expect(() => validateConfirmedMetadata('INVOICE', {
      merchantName: 'Example Store',
      purchaseDate: '2999-01-01',
    })).toThrow('Purchase date cannot be in the future.');

    expect(() => validateConfirmedMetadata('INVOICE', {
      merchantName: 'Example Store',
      purchaseDate: '2025-01-01',
      totalAmount: 'not-a-number',
    })).toThrow('Enter a valid non-negative total amount.');
  });

  test('extracts receipt suggestions from parsed text for user review', () => {
    const metadata = suggestMetadata([
      'Example Electronics',
      'Invoice # INV-12345',
      'Date 2025-06-12',
      'Total: USD 899.99',
    ].join('\n'));

    expect(metadata).toMatchObject({
      invoiceNumber: 'INV-12345',
      merchantName: 'Example Electronics',
      purchaseDate: '2025-06-12',
      totalAmount: '899.99',
    });
    expect(metadata).not.toHaveProperty('status', 'VERIFIED');
  });

  test('never verifies uploads, OCR, confirmation, or unverified identifiers', () => {
    expect(registrationStatusForEvidence({hasEvidence: true, verifiedDocumentScore: 69}))
      .toBe('UNDER_REVIEW');
    expect(registrationStatusForEvidence({hasEvidence: false}))
      .toBe('PENDING_OWNERSHIP_VERIFICATION');
    expect(registrationStatusForEvidence({hasEvidence: true, verifiedDocumentScore: 70}))
      .toBe('UNDER_REVIEW');
    expect(registrationStatusForEvidence({hasEvidence: true, hasVerifiedDocument: true, verifiedDocumentScore: 70}))
      .toBe('VERIFIED');
    expect(registrationStatusForEvidence({hasEvidence: true, staffVerifiedIdentifier: true}))
      .toBe('VERIFIED');
  });
});

describe('meaningfulText (a scanned PDF has page markers, not text)', () => {
  const {meaningfulText} = require('../src/services/ownership-documents');
  it('treats a page marker alone, or empty text, as no text at all', () => {
    expect(meaningfulText('-- 1 of 1 --')).toBe('');
    expect(meaningfulText('\n-- 1 of 2 --\n\n-- 2 of 2 --\n')).toBe('');
    expect(meaningfulText('')).toBe('');
    expect(meaningfulText(null)).toBe('');
  });
  it('keeps real text, and drops only the page markers around it', () => {
    const text = meaningfulText('TechMart Electronics\nReceipt No.: TM-2022-084731\n-- 1 of 1 --');
    expect(text).toContain('TechMart Electronics');
    expect(text).not.toContain('1 of 1');
  });
});
