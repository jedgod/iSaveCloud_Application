/*
  Warnings:

  - You are about to drop the column `fileUrl` on the `DeviceBackup` table. All the data in the column will be lost.
  - Added the required column `file_url` to the `DeviceBackup` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "RestoreJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- AlterTable
ALTER TABLE "DeviceBackup" DROP COLUMN "fileUrl",
ADD COLUMN     "file_url" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "RecoveryLocationPoint" (
    "id" TEXT NOT NULL,
    "recoveryCaseId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "source" TEXT NOT NULL DEFAULT 'DEVICE_AGENT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryLocationPoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrustedContact" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "relationship" TEXT,
    "notifyOnRecovery" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrustedContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RestoreJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "backupId" TEXT NOT NULL,
    "sourceDeviceId" TEXT NOT NULL,
    "targetDeviceId" TEXT NOT NULL,
    "status" "RestoreJobStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "RestoreJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecoveryLocationPoint_recoveryCaseId_createdAt_idx" ON "RecoveryLocationPoint"("recoveryCaseId", "createdAt");

-- CreateIndex
CREATE INDEX "TrustedContact_userId_createdAt_idx" ON "TrustedContact"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "RestoreJob_userId_createdAt_idx" ON "RestoreJob"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "RecoveryLocationPoint" ADD CONSTRAINT "RecoveryLocationPoint_recoveryCaseId_fkey" FOREIGN KEY ("recoveryCaseId") REFERENCES "RecoveryCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
