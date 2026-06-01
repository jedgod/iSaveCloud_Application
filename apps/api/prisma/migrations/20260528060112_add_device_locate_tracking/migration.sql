-- CreateTable
CREATE TABLE "device_locations" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "address" TEXT,
    "accuracy" DOUBLE PRECISION,
    "battery" INTEGER,
    "networkType" TEXT,
    "source" TEXT NOT NULL DEFAULT 'DEVICE_AGENT',
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_locations_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "device_locations" ADD CONSTRAINT "device_locations_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
