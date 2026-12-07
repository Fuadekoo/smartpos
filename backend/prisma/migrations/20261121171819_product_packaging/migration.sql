-- AlterTable
ALTER TABLE "purchase_items" ADD COLUMN     "packagingFactor" DECIMAL(14,3) NOT NULL DEFAULT 1,
ADD COLUMN     "packagingId" UUID,
ADD COLUMN     "packagingName" VARCHAR(50);

-- AlterTable
ALTER TABLE "sale_items" ADD COLUMN     "packagingFactor" DECIMAL(14,3) NOT NULL DEFAULT 1,
ADD COLUMN     "packagingId" UUID,
ADD COLUMN     "packagingName" VARCHAR(50);

-- CreateTable
CREATE TABLE "product_packagings" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "factor" DECIMAL(14,3) NOT NULL,
    "barcode" VARCHAR(64),
    "sellingPrice" DECIMAL(14,2),
    "purchasePrice" DECIMAL(14,4),
    "canSell" BOOLEAN NOT NULL DEFAULT true,
    "canPurchase" BOOLEAN NOT NULL DEFAULT true,
    "isDefaultPurchase" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_packagings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_packagings_barcode_key" ON "product_packagings"("barcode");

-- CreateIndex
CREATE INDEX "product_packagings_productId_idx" ON "product_packagings"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "product_packagings_productId_name_key" ON "product_packagings"("productId", "name");

-- AddForeignKey
ALTER TABLE "product_packagings" ADD CONSTRAINT "product_packagings_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_packagingId_fkey" FOREIGN KEY ("packagingId") REFERENCES "product_packagings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_packagingId_fkey" FOREIGN KEY ("packagingId") REFERENCES "product_packagings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A packaging always holds more than one base unit (1 crate = 24 bottles).
ALTER TABLE "product_packagings" ADD CONSTRAINT "product_packagings_factor_check" CHECK ("factor" > 1);
