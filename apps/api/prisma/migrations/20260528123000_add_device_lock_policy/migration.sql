-- CreateTable
CREATE TABLE "device_lock_policies" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "requirePin" BOOLEAN NOT NULL DEFAULT true,
    "disableBiometricBypass" BOOLEAN NOT NULL DEFAULT false,
    "recoveryMessage" TEXT,
    "callbackNumber" TEXT,
    "enableSirenAfterLock" BOOLEAN NOT NULL DEFAULT false,
    "evidenceModeEnabled" BOOLEAN NOT NULL DEFAULT false,
    "disableUsbDebugging" BOOLEAN NOT NULL DEFAULT true,
    "preventAgentLogout" BOOLEAN NOT NULL DEFAULT true,
    "autoLockAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "device_lock_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "device_lock_policies_deviceId_key" ON "device_lock_policies"("deviceId");

-- AddForeignKey
ALTER TABLE "device_lock_policies" ADD CONSTRAINT "device_lock_policies_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
