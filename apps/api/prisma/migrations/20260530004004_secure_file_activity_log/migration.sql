-- CreateTable
CREATE TABLE "SecureShare" (
    "id" TEXT NOT NULL,
    "shareCode" TEXT NOT NULL,
    "resourceName" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "recipientEmail" TEXT NOT NULL,
    "accessPolicy" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "passcodeHash" TEXT,
    "otpRequired" BOOLEAN NOT NULL DEFAULT false,
    "watermark" BOOLEAN NOT NULL DEFAULT true,
    "downloadAllowed" BOOLEAN NOT NULL DEFAULT false,
    "accessCount" INTEGER NOT NULL DEFAULT 0,
    "lastOpenedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecureShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecureShareEvent" (
    "id" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "result" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecureShareEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecureFile" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "folder" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "ownerName" TEXT NOT NULL,
    "sensitivity" TEXT NOT NULL DEFAULT 'PRIVATE',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "encrypted" BOOLEAN NOT NULL DEFAULT true,
    "scanned" BOOLEAN NOT NULL DEFAULT false,
    "versioned" BOOLEAN NOT NULL DEFAULT true,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "checksum" TEXT,
    "storageKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecureFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileActivityLog" (
    "id" TEXT NOT NULL,
    "fileId" TEXT,
    "actorName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "result" TEXT NOT NULL DEFAULT 'SUCCESS',
    "ipAddress" TEXT,
    "device" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FileActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SecureShare_shareCode_key" ON "SecureShare"("shareCode");

-- AddForeignKey
ALTER TABLE "SecureShareEvent" ADD CONSTRAINT "SecureShareEvent_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "SecureShare"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileActivityLog" ADD CONSTRAINT "FileActivityLog_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "SecureFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
