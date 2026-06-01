/*
  Warnings:

  - The `backupType` column on the `device_backups` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - Added the required column `updatedAt` to the `device_backups` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "BackupStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "BackupType" AS ENUM ('FULL', 'INCREMENTAL', 'EVIDENCE', 'RECOVERY');

-- AlterTable
ALTER TABLE "device_backups" ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "encryptionKey" TEXT,
ADD COLUMN     "failedAt" TIMESTAMP(3),
ADD COLUMN     "failureReason" TEXT,
ADD COLUMN     "fileUrl" TEXT,
ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "startedAt" TIMESTAMP(3),
ADD COLUMN     "status" "BackupStatus" NOT NULL DEFAULT 'QUEUED',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL,
DROP COLUMN "backupType",
ADD COLUMN     "backupType" "BackupType" NOT NULL DEFAULT 'INCREMENTAL',
ALTER COLUMN "fileKey" DROP NOT NULL,
ALTER COLUMN "sizeBytes" SET DEFAULT 0;

-- CreateTable
CREATE TABLE "backup_jobs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "backupId" TEXT,
    "backupType" "BackupType" NOT NULL,
    "status" "BackupStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "commandId" TEXT,
    "requestedBy" TEXT,
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "backup_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_restore_jobs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "backupId" TEXT NOT NULL,
    "sourceDeviceId" TEXT NOT NULL,
    "targetDeviceId" TEXT NOT NULL,
    "status" "BackupStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "backup_restore_jobs_pkey" PRIMARY KEY ("id")
);
