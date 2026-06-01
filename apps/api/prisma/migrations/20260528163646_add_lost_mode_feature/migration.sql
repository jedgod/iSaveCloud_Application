/*
  Warnings:

  - The `status` column on the `recovery_cases` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - Changed the type of `type` on the `recovery_cases` table. No cast exists, the column would be dropped and recreated, which cannot be done if there is data, since the column is required.

*/
-- CreateEnum
CREATE TYPE "LostModeStatus" AS ENUM ('ACTIVE', 'STOPPED', 'FAILED');

-- AlterEnum
ALTER TYPE "RecoveryCaseStatus" ADD VALUE 'LOST_MODE_ACTIVE';

-- AlterTable
ALTER TABLE "recovery_cases" DROP COLUMN "type",
ADD COLUMN     "type" "RecoveryCaseType" NOT NULL,
DROP COLUMN "status",
ADD COLUMN     "status" "RecoveryCaseStatus" NOT NULL DEFAULT 'OPEN';

-- CreateTable
CREATE TABLE "lost_mode_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "recoveryCaseId" TEXT NOT NULL,
    "status" "LostModeStatus" NOT NULL DEFAULT 'ACTIVE',
    "aggressiveHeartbeat" BOOLEAN NOT NULL DEFAULT true,
    "continuousLocation" BOOLEAN NOT NULL DEFAULT true,
    "captureNetworkChanges" BOOLEAN NOT NULL DEFAULT true,
    "simChangeDetection" BOOLEAN NOT NULL DEFAULT true,
    "tamperDetection" BOOLEAN NOT NULL DEFAULT true,
    "disableFactoryReset" BOOLEAN NOT NULL DEFAULT true,
    "lockDevice" BOOLEAN NOT NULL DEFAULT true,
    "preserveBackup" BOOLEAN NOT NULL DEFAULT true,
    "evidenceTimelineEnabled" BOOLEAN NOT NULL DEFAULT true,
    "notifyTrustedContacts" BOOLEAN NOT NULL DEFAULT true,
    "generatePoliceCase" BOOLEAN NOT NULL DEFAULT true,
    "ownerMessage" TEXT,
    "callbackNumber" TEXT,
    "heartbeatIntervalSeconds" INTEGER NOT NULL DEFAULT 30,
    "locationIntervalSeconds" INTEGER NOT NULL DEFAULT 30,
    "activatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stoppedAt" TIMESTAMP(3),
    "stopReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lost_mode_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lost_mode_sessions_recoveryCaseId_key" ON "lost_mode_sessions"("recoveryCaseId");

-- AddForeignKey
ALTER TABLE "lost_mode_sessions" ADD CONSTRAINT "lost_mode_sessions_recoveryCaseId_fkey" FOREIGN KEY ("recoveryCaseId") REFERENCES "recovery_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
