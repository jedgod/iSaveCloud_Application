/*
  Warnings:

  - You are about to drop the column `format` on the `device_report_exports` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "device_report_exports" DROP COLUMN "format",
ADD COLUMN     "fileKey" TEXT,
ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'GENERATED';

-- AlterTable
ALTER TABLE "ownership_proofs" ADD COLUMN     "metadata" JSONB;
