-- CreateTable
CREATE TABLE "payment_devices" (
    "id" UUID NOT NULL,
    "deviceId" VARCHAR(100) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "branchId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "pairedById" UUID NOT NULL,
    "pairedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),
    "lastUserId" UUID,
    "lastIp" VARCHAR(64),
    "status" JSONB,
    "model" VARCHAR(100),
    "osVersion" VARCHAR(40),
    "appVersion" VARCHAR(40),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_pairing_codes" (
    "id" UUID NOT NULL,
    "codeHash" VARCHAR(64) NOT NULL,
    "name" VARCHAR(80),
    "branchId" UUID,
    "createdById" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "usedByDeviceId" VARCHAR(100),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_pairing_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_devices_deviceId_key" ON "payment_devices"("deviceId");

-- CreateIndex
CREATE INDEX "payment_devices_branchId_idx" ON "payment_devices"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "device_pairing_codes_codeHash_key" ON "device_pairing_codes"("codeHash");

-- CreateIndex
CREATE INDEX "device_pairing_codes_expiresAt_idx" ON "device_pairing_codes"("expiresAt");

-- AddForeignKey
ALTER TABLE "payment_devices" ADD CONSTRAINT "payment_devices_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_devices" ADD CONSTRAINT "payment_devices_pairedById_fkey" FOREIGN KEY ("pairedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_devices" ADD CONSTRAINT "payment_devices_lastUserId_fkey" FOREIGN KEY ("lastUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_pairing_codes" ADD CONSTRAINT "device_pairing_codes_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_pairing_codes" ADD CONSTRAINT "device_pairing_codes_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

