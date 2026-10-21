export type OwnershipDocumentType = 'RECEIPT' | 'PURCHASE_RECEIPT' | 'INVOICE' | 'WARRANTY' | 'WARRANTY_CARD' | 'DEVICE_BOX_LABEL' | 'DEVICE_BOX' | 'DEVICE_PHOTO' | 'OTHER';
export type OwnershipExtractionStatus = 'NOT_STARTED' | 'PROCESSING' | 'EXTRACTED' | 'FAILED';
export type OwnershipVerificationStatus = 'UPLOADED' | 'PROCESSING' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED' | 'NEEDS_MORE_INFORMATION';
export type OwnershipDocument = {
    id: string;
    deviceId: string | null;
    documentType: OwnershipDocumentType;
    originalName: string;
    mimeType: string;
    extractionStatus: OwnershipExtractionStatus;
    verificationStatus: OwnershipVerificationStatus;
    userConfirmed: boolean;
    extractionConfidence: number | null;
    createdAt: string;
    reviewedAt: string | null;
    rejectionReason: string | null;
};
export type OwnershipEvidenceEvent = {
    id: string;
    deviceId: string;
    documentId: string | null;
    eventType: string;
    metadata: Record<string, unknown>;
    createdAt: string;
};
export type OwnershipDownloadUrl = {
    url: string;
    expiresAt: string;
};
//# sourceMappingURL=ownership.d.ts.map