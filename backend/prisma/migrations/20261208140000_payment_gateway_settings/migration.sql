-- CreateTable
CREATE TABLE "payment_gateway_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "provider" VARCHAR(30) NOT NULL,
    "environment" VARCHAR(20) NOT NULL,
    "currency" VARCHAR(3),
    "tapMode" VARCHAR(20) NOT NULL DEFAULT 'disabled',
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_gateway_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_gateway_credentials" (
    "environment" VARCHAR(20) NOT NULL,
    "merchantId" VARCHAR(100),
    "keyId" VARCHAR(100),
    "secretKeyEnc" TEXT,
    "webhookSecretEnc" TEXT,
    "tapMerchantId" VARCHAR(100),
    "tapSecretKeyEnc" TEXT,
    "lastTestAt" TIMESTAMP(3),
    "lastTestOk" BOOLEAN,
    "lastTestMessage" VARCHAR(255),
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_gateway_credentials_pkey" PRIMARY KEY ("environment")
);

