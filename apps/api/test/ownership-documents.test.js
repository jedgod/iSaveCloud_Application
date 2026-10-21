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
