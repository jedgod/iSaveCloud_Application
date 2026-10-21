import type {OwnershipDocumentDraft} from './receipt.types';

export const MAX_OWNERSHIP_FILE_BYTES = 15 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/heic',
  'image/heif',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export function normalizePurchaseDate(value: string): string {
  const trimmed = value.trim();
  const yearFirst = trimmed.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (yearFirst?.[1] && yearFirst[2] && yearFirst[3]) {
    return `${yearFirst[1]}-${yearFirst[2].padStart(2, '0')}-${yearFirst[3].padStart(2, '0')}`;
  }
  const monthFirst = trimmed.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  if (monthFirst?.[1] && monthFirst[2] && monthFirst[3]) {
    return `${monthFirst[3]}-${monthFirst[1].padStart(2, '0')}-${monthFirst[2].padStart(2, '0')}`;
  }
  return trimmed;
}

export function validateOwnershipFile(file: {
  mimeType?: string | null;
  sizeBytes?: number | null;
}): string | null {
  if (file.sizeBytes != null && file.sizeBytes > MAX_OWNERSHIP_FILE_BYTES) {
    return 'Choose a file smaller than 15 MB.';
  }
  if (!file.mimeType || !ALLOWED_MIME_TYPES.has(file.mimeType.toLowerCase())) {
    return 'Use a PDF, JPG, PNG, WEBP, or HEIC file.';
  }
  return null;
}

export function validateOwnershipDocuments(documents: OwnershipDocumentDraft[]): string | null {
  for (const document of documents) {
    const fileError = validateOwnershipFile(document);
    if (fileError) return `${document.fileName}: ${fileError}`;

    if (document.type === 'PURCHASE_RECEIPT' || document.type === 'INVOICE') {
      if (!document.metadata.merchantName.trim()) return 'Enter the merchant or seller name.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(document.metadata.purchaseDate)) {
        return 'Enter the purchase date as YYYY-MM-DD.';
      }
      const purchaseDate = new Date(`${document.metadata.purchaseDate}T00:00:00Z`);
      if (Number.isNaN(purchaseDate.getTime()) || purchaseDate > new Date()) {
        return 'Purchase date cannot be in the future.';
      }
      if (document.metadata.totalAmount) {
        const totalAmount = Number(document.metadata.totalAmount);
        if (!Number.isFinite(totalAmount) || totalAmount < 0) {
          return 'Enter a valid non-negative total amount.';
        }
      }
    }
  }
  return null;
}
