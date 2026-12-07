-- Card payments through a payment gateway (Visa Acceptance / Cybersource or mock).
-- Additive only: new tables plus a nullable link column on "payments".

-- CreateEnum
CREATE TYPE "CardPaymentStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED', 'FAILED', 'VOIDED', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentEnvironment" AS ENUM ('SANDBOX', 'PRODUCTION');

-- CreateEnum
CREATE TYPE "CardPaymentEventType" AS ENUM ('CREATED', 'STATUS_CHANGED', 'PROVIDER_ERROR', 'SALE_COMPLETION_FAILED', 'REFUND', 'WEBHOOK', 'RECONCILIATION');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "cardPaymentId" UUID;

-- CreateTable
CREATE TABLE "card_payments" (
    "id" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" "CardPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "provider" VARCHAR(30) NOT NULL,
    "environment" "PaymentEnvironment" NOT NULL,
    "providerTxnId" VARCHAR(64),
    "authCode" VARCHAR(16),
    "maskedPan" VARCHAR(4),
    "cardBrand" VARCHAR(20),
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "errorCode" VARCHAR(64),
    "errorMessage" VARCHAR(255),
    "refundedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "otherTenders" JSONB,
    "note" VARCHAR(500),
    "initiatedById" UUID NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "card_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_payment_events" (
    "id" UUID NOT NULL,
    "cardPaymentId" UUID,
    "type" "CardPaymentEventType" NOT NULL,
    "source" VARCHAR(20) NOT NULL,
    "fromStatus" "CardPaymentStatus",
    "toStatus" "CardPaymentStatus",
    "externalId" VARCHAR(100),
    "message" VARCHAR(500),
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "card_payments_providerTxnId_key" ON "card_payments"("providerTxnId");

-- CreateIndex
CREATE UNIQUE INDEX "card_payments_idempotencyKey_key" ON "card_payments"("idempotencyKey");

-- CreateIndex
CREATE INDEX "card_payments_saleId_idx" ON "card_payments"("saleId");

-- CreateIndex
CREATE INDEX "card_payments_status_createdAt_idx" ON "card_payments"("status", "createdAt");

-- CreateIndex
CREATE INDEX "card_payments_createdAt_idx" ON "card_payments"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "card_payment_events_externalId_key" ON "card_payment_events"("externalId");

-- CreateIndex
CREATE INDEX "card_payment_events_cardPaymentId_createdAt_idx" ON "card_payment_events"("cardPaymentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "payments_cardPaymentId_key" ON "payments"("cardPaymentId");

-- AddForeignKey
ALTER TABLE "card_payments" ADD CONSTRAINT "card_payments_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_payments" ADD CONSTRAINT "card_payments_initiatedById_fkey" FOREIGN KEY ("initiatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_payment_events" ADD CONSTRAINT "card_payment_events_cardPaymentId_fkey" FOREIGN KEY ("cardPaymentId") REFERENCES "card_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_cardPaymentId_fkey" FOREIGN KEY ("cardPaymentId") REFERENCES "card_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Constraints Prisma cannot express ----------------------------------------
-- PCI: only the last four digits of a card may ever be stored.
ALTER TABLE "card_payments" ADD CONSTRAINT "card_payments_maskedPan_last4"
  CHECK ("maskedPan" IS NULL OR "maskedPan" ~ '^[0-9]{4}$');
ALTER TABLE "card_payments" ADD CONSTRAINT "card_payments_amount_positive"
  CHECK ("amount" > 0);
ALTER TABLE "card_payments" ADD CONSTRAINT "card_payments_refunded_range"
  CHECK ("refundedAmount" >= 0 AND "refundedAmount" <= "amount");
