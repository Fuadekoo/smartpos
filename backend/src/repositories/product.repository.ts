import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const productSelect = {
  id: true,
  name: true,
  sku: true,
  barcode: true,
  description: true,
  categoryId: true,
  brandId: true,
  unitId: true,
  taxCategoryId: true,
  purchasePrice: true,
  sellingPrice: true,
  wholesalePrice: true,
  wholesaleMinQty: true,
  minStockLevel: true,
  reorderQuantity: true,
  imageUrl: true,
  trackExpiry: true,
  trackBatches: true,
  isActive: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { id: true, name: true, parent: { select: { name: true } } } },
  brand: { select: { id: true, name: true } },
  unit: { select: { id: true, name: true, abbreviation: true, allowDecimal: true } },
  taxCategory: { select: { id: true, name: true, code: true, rate: true } },
  packagings: {
    select: {
      id: true,
      name: true,
      factor: true,
      barcode: true,
      sellingPrice: true,
      purchasePrice: true,
      canSell: true,
      canPurchase: true,
      isDefaultPurchase: true,
      sortOrder: true,
    },
    orderBy: [{ sortOrder: 'asc' }, { factor: 'asc' }],
  },
} satisfies Prisma.ProductSelect;

export type ProductRecord = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

export const priceSelect = {
  id: true,
  productId: true,
  priceType: true,
  price: true,
  minQuantity: true,
  branchId: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
} satisfies Prisma.ProductPriceSelect;

export type PriceRecord = Prisma.ProductPriceGetPayload<{ select: typeof priceSelect }>;

const notDeleted = { deletedAt: null } as const;

export const productRepository = {
  findById(id: string, db: Db = prisma): Promise<ProductRecord | null> {
    return db.product.findFirst({ where: { id, ...notDeleted }, select: productSelect });
  },

  findByIdIncludingDeleted(id: string, db: Db = prisma): Promise<ProductRecord | null> {
    return db.product.findUnique({ where: { id }, select: productSelect });
  },

  /** Exact match on barcode or SKU — the POS scanner path (both columns are uniquely indexed). */
  findByCode(code: string, db: Db = prisma): Promise<ProductRecord | null> {
    return db.product.findFirst({
      where: { ...notDeleted, OR: [{ barcode: code }, { sku: code.toUpperCase() }] },
      select: productSelect,
    });
  },

  /** Scanner path for packages: the product whose packaging (crate, carton…) has this barcode. */
  async findByPackagingBarcode(
    code: string,
    db: Db = prisma,
  ): Promise<{ product: ProductRecord; packagingId: string } | null> {
    const hit = await db.productPackaging.findFirst({
      where: { barcode: code, product: notDeleted },
      select: { id: true, product: { select: productSelect } },
    });
    return hit ? { product: hit.product, packagingId: hit.id } : null;
  },

  async list(
    params: {
      where: Prisma.ProductWhereInput;
      orderBy: Prisma.ProductOrderByWithRelationInput[];
      skip?: number;
      take?: number;
    },
    db: Db = prisma,
  ): Promise<{ items: ProductRecord[]; total: number }> {
    const where = { ...params.where, ...notDeleted };
    const [items, total] = await Promise.all([
      db.product.findMany({ ...params, where, select: productSelect }),
      db.product.count({ where }),
    ]);
    return { items, total };
  },

  findManyBySkus(skus: string[], db: Db = prisma) {
    return db.product.findMany({
      where: { sku: { in: skus } },
      select: { id: true, sku: true, barcode: true, deletedAt: true },
    });
  },

  findManyByBarcodes(barcodes: string[], db: Db = prisma) {
    return db.product.findMany({
      where: { barcode: { in: barcodes } },
      select: { id: true, sku: true, barcode: true },
    });
  },

  skuExists: (sku: string, db: Db = prisma) =>
    db.product.count({ where: { sku } }).then((n) => n > 0),
  barcodeExists: (barcode: string, db: Db = prisma) =>
    db.product.count({ where: { barcode } }).then((n) => n > 0),

  create(data: Prisma.ProductUncheckedCreateInput, db: Db = prisma) {
    return db.product.create({ data, select: productSelect });
  },

  update(id: string, data: Prisma.ProductUncheckedUpdateInput, db: Db = prisma) {
    return db.product.update({ where: { id }, data, select: productSelect });
  },

  hardDelete(id: string, db: Db = prisma) {
    return db.product.delete({ where: { id }, select: { id: true } });
  },

  /** True when the product appears in any stock, sales or purchasing record. */
  async hasHistory(id: string, db: Db = prisma): Promise<boolean> {
    const [movements, saleItems, purchaseItems, inventories] = await Promise.all([
      db.stockMovement.count({ where: { productId: id } }),
      db.saleItem.count({ where: { productId: id } }),
      db.purchaseItem.count({ where: { productId: id } }),
      db.inventory.count({ where: { productId: id } }),
    ]);
    return movements + saleItems + purchaseItems + inventories > 0;
  },

  /** Total on-hand quantity across all branches. */
  async totalStock(id: string, db: Db = prisma) {
    const result = await db.inventory.aggregate({
      where: { productId: id },
      _sum: { quantity: true },
    });
    return result._sum.quantity;
  },

  // --- Price lists ------------------------------------------------------------
  findPrices(productId: string, db: Db = prisma): Promise<PriceRecord[]> {
    return db.productPrice.findMany({
      where: { productId },
      select: priceSelect,
      orderBy: [{ priceType: 'asc' }, { minQuantity: 'asc' }],
    });
  },

  /** Price rules that can apply in a branch now or later (offline POS pricing). */
  findPriceRulesForBranch(branchId: string, now: Date, db: Db = prisma) {
    return db.productPrice.findMany({
      where: {
        isActive: true,
        product: { ...notDeleted, isActive: true },
        OR: [{ branchId: null }, { branchId }],
        AND: [{ OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
      },
      select: priceSelect,
    });
  },

  findPrice(productId: string, priceId: string, db: Db = prisma): Promise<PriceRecord | null> {
    return db.productPrice.findFirst({ where: { id: priceId, productId }, select: priceSelect });
  },

  createPrice(data: Prisma.ProductPriceUncheckedCreateInput, db: Db = prisma) {
    return db.productPrice.create({ data, select: priceSelect });
  },

  updatePrice(priceId: string, data: Prisma.ProductPriceUncheckedUpdateInput, db: Db = prisma) {
    return db.productPrice.update({ where: { id: priceId }, data, select: priceSelect });
  },

  deletePrice(priceId: string, db: Db = prisma) {
    return db.productPrice.delete({ where: { id: priceId }, select: { id: true } });
  },
};

/** Reference lookups used to validate product input. */
export const productReferenceRepository = {
  category: (id: string, db: Db = prisma) =>
    db.category.findUnique({ where: { id }, select: { id: true, isActive: true } }),
  brand: (id: string, db: Db = prisma) =>
    db.brand.findUnique({ where: { id }, select: { id: true, isActive: true } }),
  unit: (id: string, db: Db = prisma) =>
    db.unit.findUnique({ where: { id }, select: { id: true, isActive: true, allowDecimal: true } }),
  taxCategory: (id: string, db: Db = prisma) =>
    db.taxCategory.findUnique({ where: { id }, select: { id: true, isActive: true } }),
  defaultTaxCategory: (db: Db = prisma) =>
    db.taxCategory.findFirst({ where: { isDefault: true, isActive: true }, select: { id: true } }),
  branch: (id: string, db: Db = prisma) =>
    db.branch.findUnique({ where: { id }, select: { id: true } }),

  /** Everything an import needs to resolve names/codes to ids, in one round trip. */
  async importLookups(db: Db = prisma) {
    const [units, taxes, brands, categories] = await Promise.all([
      db.unit.findMany({
        where: { isActive: true },
        select: { id: true, name: true, abbreviation: true, allowDecimal: true },
      }),
      db.taxCategory.findMany({
        where: { isActive: true },
        select: { id: true, code: true, isDefault: true },
      }),
      db.brand.findMany({ select: { id: true, name: true } }),
      db.category.findMany({ select: { id: true, name: true, parentId: true } }),
    ]);
    return { units, taxes, brands, categories };
  },
};

/** Packagings (crate, carton…) of products. */
export const packagingRepository = {
  /** Packagings of many products, purchase default first, then largest. */
  forProducts(productIds: string[], db: Db = prisma) {
    return db.productPackaging.findMany({
      where: { productId: { in: productIds } },
      select: { productId: true, name: true, factor: true, isDefaultPurchase: true },
      orderBy: [{ isDefaultPurchase: 'desc' }, { factor: 'desc' }],
    });
  },

  listForProduct(productId: string, db: Db = prisma) {
    return db.productPackaging.findMany({ where: { productId }, select: { id: true } });
  },

  /** Who already uses a barcode, as a product barcode or a packaging barcode. */
  async barcodeOwner(barcode: string, db: Db = prisma) {
    // Sequential: this runs inside transactions, where parallel queries on one client are unsafe.
    const product = await db.product.findFirst({
      where: { barcode },
      select: { id: true, name: true },
    });
    const packaging = await db.productPackaging.findFirst({
      where: { barcode },
      select: { id: true, productId: true, name: true, product: { select: { name: true } } },
    });
    return { product, packaging };
  },

  create(data: Prisma.ProductPackagingUncheckedCreateInput, db: Db = prisma) {
    return db.productPackaging.create({ data, select: { id: true } });
  },

  update(id: string, data: Prisma.ProductPackagingUncheckedUpdateInput, db: Db = prisma) {
    return db.productPackaging.update({ where: { id }, data, select: { id: true } });
  },

  deleteMany(ids: string[], db: Db = prisma) {
    return db.productPackaging.deleteMany({ where: { id: { in: ids } } });
  },
};
