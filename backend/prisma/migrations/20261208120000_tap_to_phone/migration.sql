-- Tap to phone (Android companion app) payments reuse card_payments.
-- Additive only: two enum values, nullable columns, foreign keys and an index.

-- AlterEnum
ALTER TYPE "CardPaymentStatus" ADD VALUE 'CANCELLED';

-- AlterEnum
ALTER TYPE "CardPaymentEventType" ADD VALUE 'CLAIMED';
ALTER TYPE "CardPaymentEventType" ADD VALUE 'VERIFIED';

-- AlterTable
ALTER TABLE "card_payments" ADD COLUMN     "claimedAt" TIMESTAMP(3),
ADD COLUMN     "claimedById" UUID,
ADD COLUMN     "claimedDeviceId" VARCHAR(100),
ADD COLUMN     "verifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedById" UUID;

-- CreateIndex
CREATE INDEX "card_payments_provider_status_idx" ON "card_payments"("provider", "status");

-- AddForeignKey
ALTER TABLE "card_payments" ADD CONSTRAINT "card_payments_claimedById_fkey" FOREIGN KEY ("claimedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_payments" ADD CONSTRAINT "card_payments_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A claim names both the user and the device, or neither.
ALTER TABLE "card_payments" ADD CONSTRAINT "card_payments_claim_check"
  CHECK (("claimedById" IS NULL) = ("claimedDeviceId" IS NULL));
