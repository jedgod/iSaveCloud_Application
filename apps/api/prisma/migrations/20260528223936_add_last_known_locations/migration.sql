-- AlterTable
ALTER TABLE "device_locations" ADD COLUMN     "city" TEXT,
ADD COLUMN     "country" TEXT,
ADD COLUMN     "markerColor" TEXT NOT NULL DEFAULT 'blue',
ADD COLUMN     "region" TEXT,
ALTER COLUMN "lat" DROP NOT NULL,
ALTER COLUMN "lng" DROP NOT NULL;
