export type OwnershipDocumentType =
  | 'PURCHASE_RECEIPT'
  | 'INVOICE'
  | 'WARRANTY_CARD'
  | 'DEVICE_BOX'
  | 'DEVICE_PHOTO';

export type OwnershipDocumentStatus =
  | 'UPLOADED'
  | 'PROCESSING'
  | 'PENDING_REVIEW'
  | 'VERIFIED'
  | 'REJECTED'
  | 'NEEDS_MORE_INFORMATION';

export type ExtractionStatus = 'NOT_STARTED' | 'PROCESSING' | 'EXTRACTED' | 'FAILED';

export type OwnershipDocumentSource = 'CAMERA' | 'PHOTOS' | 'FILES';

export type ReceiptMetadata = {
  currency: string;
  deviceIdentifier: string;
  invoiceNumber: string;
  merchantName: string;
  notes: string;
  purchaseDate: string;
  purchaserName: string;
  totalAmount: string;
};

export type OwnershipDocumentDraft = {
  extractionStatus: ExtractionStatus;
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
  source: OwnershipDocumentSource;
  type: OwnershipDocumentType;
  uri: string;
  verificationStatus: OwnershipDocumentStatus;
  metadata: ReceiptMetadata;
};

export const DOCUMENT_LABELS: Record<OwnershipDocumentType, string> = {
  DEVICE_BOX: 'Device Box',
  DEVICE_PHOTO: 'Device Photo',
  INVOICE: 'Invoice',
  PURCHASE_RECEIPT: 'Receipt',
  WARRANTY_CARD: 'Warranty',
};

export function createReceiptMetadata(): ReceiptMetadata {
  return {
    currency: 'USD',
    deviceIdentifier: '',
    invoiceNumber: '',
    merchantName: '',
    notes: '',
    purchaseDate: '',
    purchaserName: '',
    totalAmount: '',
  };
}
