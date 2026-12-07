import { fuzzySql } from '../utils/fuzzySearch.js';
import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import { Prisma } from '../generated/prisma/client.js';

// -----------------------------------------------------------------------------
// Locking primitives (used only by the stock ledger, inside a transaction)
// -----------------------------------------------------------------------------

export interface LockedInventory {
  id: string;
  quantity: Prisma.Decimal;
  averageCost: Prisma.Decimal;
}

export interface LockedBatch {
  id: string;
  batchNumber: string;
  expiryDate: Date | null;
  quantityReceived: Prisma.Decimal;
  quantityRemaining: Prisma.Decimal;
  unitCost: Prisma.Decimal;
}

export const inventoryLockRepository = {
  /**
   * Creates the inventory row if missing, then takes a row lock on it.
   * Callers must lock rows in a deterministic order to avoid deadlocks.
   */
  async lock(tx: TxClient, branchId: string, productId: string): Promise<LockedInventory> {
    await tx.$executeRaw`
      INSERT INTO "inventories" ("id", "branchId", "productId", "updatedAt")
      VALUES (gen_random_uuid(), ${branchId}::uuid, ${productId}::uuid, NOW())
      ON CONFLICT ("branchId", "productId") DO NOTHING`;
    const rows = await tx.$queryRaw<LockedInventory[]>`
      SELECT "id", "quantity", "averageCost" FROM "inventories"
      WHERE "branchId" = ${branchId}::uuid AND "productId" = ${productId}::uuid
      FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new Error('Failed to lock inventory row');
    return row;
  },

  async lockBatchById(tx: TxClient, batchId: string, branchId: string, productId: string) {
    const rows = await tx.$queryRaw<LockedBatch[]>`
      SELECT "id", "batchNumber", "expiryDate", "quantityReceived", "quantityRemaining", "unitCost"
      FROM "stock_batches"
      WHERE "id" = ${batchId}::uuid AND "branchId" = ${branchId}::uuid AND "productId" = ${productId}::uuid
      FOR UPDATE`;
    return rows[0] ?? null;
  },

  async lockBatchByNumber(tx: TxClient, branchId: string, productId: string, batchNumber: string) {
    const rows = await tx.$queryRaw<LockedBatch[]>`
      SELECT "id", "batchNumber", "expiryDate", "quantityReceived", "quantityRemaining", "unitCost"
      FROM "stock_batches"
      WHERE "branchId" = ${branchId}::uuid AND "productId" = ${productId}::uuid AND "batchNumber" = ${batchNumber}
      FOR UPDATE`;
    return rows[0] ?? null;
  },

  /**
   * Locks batches with stock in FEFO order (first expiring first out; batches
   * without expiry last, then oldest received). Expired batches are excluded
   * unless `includeExpiredBefore` is null.
   */
  lockAvailableBatches(
    tx: TxClient,
    branchId: string,
    productId: string,
    notExpiredOn: string | null,
  ) {
    const expiryFilter = notExpiredOn
      ? Prisma.sql`AND ("expiryDate" IS NULL OR "expiryDate" >= ${notExpiredOn}::date)`
      : Prisma.empty;
    return tx.$queryRaw<LockedBatch[]>`
      SELECT "id", "batchNumber", "expiryDate", "quantityReceived", "quantityRemaining", "unitCost"
      FROM "stock_batches"
      WHERE "branchId" = ${branchId}::uuid AND "productId" = ${productId}::uuid
        AND "quantityRemaining" > 0 ${expiryFilter}
      ORDER BY "expiryDate" ASC NULLS LAST, "receivedAt" ASC, "id" ASC
      FOR UPDATE`;
  },

  /** Value-weighted average cost of the remaining batch stock. */
  async batchAverageCost(
    tx: TxClient,
    branchId: string,
    productId: string,
  ): Promise<Prisma.Decimal | null> {
    const rows = await tx.$queryRaw<Array<{ avg: Prisma.Decimal | null }>>`
      SELECT CASE WHEN SUM("quantityRemaining") > 0
                  THEN SUM("quantityRemaining" * "unitCost") / SUM("quantityRemaining") END AS "avg"
      FROM "stock_batches"
      WHERE "branchId" = ${branchId}::uuid AND "productId" = ${productId}::uuid`;
    return rows[0]?.avg ?? null;
  },
};

// -----------------------------------------------------------------------------
// Read models
// -----------------------------------------------------------------------------

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface InventoryRow {
  productId: string;
  name: string;
  sku: string;
  barcode: string | null;
  isActive: boolean;
  trackBatches: boolean;
  trackExpiry: boolean;
  categoryId: string;
  categoryName: string;
  unit: string;
  allowDecimal: boolean;
  quantity: Prisma.Decimal;
  averageCost: Prisma.Decimal;
  minStockLevel: Prisma.Decimal;
  reorderQuantity: Prisma.Decimal | null;
  binLocation: string | null;
  lastMovementAt: Date | null;
}

export interface InventoryListFilter {
  branchId: string;
  search?: string | undefined;
  categoryIds?: string[] | undefined;
  productId?: string | undefined;
  status?: StockStatus | undefined;
  includeInactive?: boolean | undefined;
}

const qty = Prisma.sql`COALESCE(i."quantity", 0)`;
const minLevel = Prisma.sql`COALESCE(i."minStockLevel", p."minStockLevel")`;

/** SQL fragment classifying a row's stock status — shared by lists and alerts. */
export const STATUS_SQL: Record<StockStatus, Prisma.Sql> = {
  out_of_stock: Prisma.sql`${qty} <= 0`,
  low_stock: Prisma.sql`${qty} > 0 AND ${qty} <= ${minLevel}`,
  in_stock: Prisma.sql`${qty} > ${minLevel}`,
};

const SORTS = {
  name: Prisma.sql`p."name"`,
  sku: Prisma.sql`p."sku"`,
  quantity: qty,
  value: Prisma.sql`${qty} * COALESCE(i."averageCost", 0)`,
  lastMovementAt: Prisma.sql`i."lastMovementAt"`,
} as const;
export type InventorySort = keyof typeof SORTS;

function inventoryWhere(f: InventoryListFilter): Prisma.Sql {
  const conditions: Prisma.Sql[] = [Prisma.sql`p."deletedAt" IS NULL`];
  if (!f.includeInactive) conditions.push(Prisma.sql`p."isActive" = true`);
  if (f.productId) conditions.push(Prisma.sql`p."id" = ${f.productId}::uuid`);
  if (f.categoryIds?.length)
    conditions.push(Prisma.sql`p."categoryId" = ANY(${f.categoryIds}::uuid[])`);
  if (f.search) {
    const contains = `%${f.search.replace(/[\\%_]/g, '\\$&')}%`;
    const prefix = `${f.search.replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push(
      Prisma.sql`(p."name" ILIKE ${contains} OR ${fuzzySql('products', 'p', f.search)} OR p."sku" ILIKE ${prefix.toUpperCase()} OR p."barcode" LIKE ${prefix})`,
    );
  }
  if (f.status) conditions.push(STATUS_SQL[f.status]);
  return Prisma.join(conditions, ' AND ');
}

const INVENTORY_FROM = (branchId: string) => Prisma.sql`
  FROM "products" p
  JOIN "categories" c ON c."id" = p."categoryId"
  JOIN "units" u ON u."id" = p."unitId"
  LEFT JOIN "inventories" i ON i."productId" = p."id" AND i."branchId" = ${branchId}::uuid`;

export const inventoryRepository = {
  /** One row per product for a branch (products never stocked show quantity 0). */
  async list(
    filter: InventoryListFilter,
    page: { skip: number; take: number; sortBy: InventorySort; sortOrder: 'asc' | 'desc' },
    db: Db = prisma,
  ): Promise<{ items: InventoryRow[]; total: number }> {
    const where = inventoryWhere(filter);
    const direction = page.sortOrder === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const [items, totals] = await Promise.all([
      db.$queryRaw<InventoryRow[]>`
        SELECT p."id" AS "productId", p."name", p."sku", p."barcode", p."isActive", p."trackBatches", p."trackExpiry",
               c."id" AS "categoryId", c."name" AS "categoryName", u."abbreviation" AS "unit", u."allowDecimal",
               ${qty} AS "quantity", COALESCE(i."averageCost", 0) AS "averageCost", ${minLevel} AS "minStockLevel",
               p."reorderQuantity", i."binLocation", i."lastMovementAt"
        ${INVENTORY_FROM(filter.branchId)}
        WHERE ${where}
        ORDER BY ${SORTS[page.sortBy]} ${direction} NULLS LAST, p."id" ASC
        LIMIT ${page.take} OFFSET ${page.skip}`,
      db.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS "count" ${INVENTORY_FROM(filter.branchId)} WHERE ${where}`,
    ]);
    return { items, total: Number(totals[0]?.count ?? 0) };
  },

  /** Counts per status for a branch (dashboard badges). */
  async statusCounts(branchId: string, db: Db = prisma) {
    const rows = await db.$queryRaw<Array<{ low: bigint; out: bigint; total: bigint }>>`
      SELECT COUNT(*) FILTER (WHERE ${STATUS_SQL.low_stock})::bigint AS "low",
             COUNT(*) FILTER (WHERE ${STATUS_SQL.out_of_stock})::bigint AS "out",
             COUNT(*)::bigint AS "total"
      ${INVENTORY_FROM(branchId)}
      WHERE p."deletedAt" IS NULL AND p."isActive" = true`;
    const row = rows[0];
    return {
      lowStock: Number(row?.low ?? 0),
      outOfStock: Number(row?.out ?? 0),
      totalProducts: Number(row?.total ?? 0),
    };
  },

  /** Quantity per branch for one product (across the given branches). */
  productStockByBranch(productId: string, branchIds: string[] | null, db: Db = prisma) {
    return db.inventory.findMany({
      where: { productId, ...(branchIds ? { branchId: { in: branchIds } } : {}) },
      select: {
        quantity: true,
        averageCost: true,
        minStockLevel: true,
        binLocation: true,
        lastMovementAt: true,
        branch: { select: { id: true, code: true, name: true } },
      },
      orderBy: { branch: { name: 'asc' } },
    });
  },

  findOne(branchId: string, productId: string, db: Db = prisma) {
    return db.inventory.findUnique({
      where: { branchId_productId: { branchId, productId } },
      select: { quantity: true, averageCost: true, minStockLevel: true, binLocation: true },
    });
  },

  /** Non-locking availability check (POS pre-validation; the ledger re-checks under lock). */
  async availableQuantities(branchId: string, productIds: string[], db: Db = prisma) {
    const rows = await db.inventory.findMany({
      where: { branchId, productId: { in: productIds } },
      select: { productId: true, quantity: true },
    });
    return new Map(rows.map((r) => [r.productId, r.quantity]));
  },

  updateSettings(
    branchId: string,
    productId: string,
    data: { minStockLevel?: string | null; binLocation?: string | null },
    db: Db = prisma,
  ) {
    return db.inventory.upsert({
      where: { branchId_productId: { branchId, productId } },
      update: data,
      create: { branchId, productId, ...data },
      select: { quantity: true, minStockLevel: true, binLocation: true },
    });
  },

  /** Inventory value by category for the given branches (null = all). */
  valuationByCategory(branchIds: string[] | null, db: Db = prisma) {
    const branchFilter = branchIds
      ? Prisma.sql`AND i."branchId" = ANY(${branchIds}::uuid[])`
      : Prisma.empty;
    return db.$queryRaw<
      Array<{
        categoryId: string;
        categoryName: string;
        quantity: Prisma.Decimal;
        value: Prisma.Decimal;
        retailValue: Prisma.Decimal;
        products: bigint;
      }>
    >`
      SELECT c."id" AS "categoryId", c."name" AS "categoryName",
             SUM(i."quantity") AS "quantity",
             SUM(i."quantity" * i."averageCost") AS "value",
             SUM(i."quantity" * p."sellingPrice") AS "retailValue",
             COUNT(DISTINCT p."id")::bigint AS "products"
      FROM "inventories" i
      JOIN "products" p ON p."id" = i."productId"
      JOIN "categories" c ON c."id" = p."categoryId"
      WHERE i."quantity" > 0 ${branchFilter}
      GROUP BY c."id", c."name"
      ORDER BY "value" DESC`;
  },

  valuationByBranch(branchIds: string[] | null, db: Db = prisma) {
    const branchFilter = branchIds
      ? Prisma.sql`AND b."id" = ANY(${branchIds}::uuid[])`
      : Prisma.empty;
    return db.$queryRaw<
      Array<{
        branchId: string;
        branchCode: string;
        branchName: string;
        value: Prisma.Decimal | null;
        retailValue: Prisma.Decimal | null;
      }>
    >`
      SELECT b."id" AS "branchId", b."code" AS "branchCode", b."name" AS "branchName",
             SUM(i."quantity" * i."averageCost") AS "value",
             SUM(i."quantity" * p."sellingPrice") AS "retailValue"
      FROM "branches" b
      LEFT JOIN "inventories" i ON i."branchId" = b."id" AND i."quantity" > 0
      LEFT JOIN "products" p ON p."id" = i."productId"
      WHERE true ${branchFilter}
      GROUP BY b."id", b."code", b."name"
      ORDER BY b."name"`;
  },
};

// -----------------------------------------------------------------------------
// Batches
// -----------------------------------------------------------------------------

export const batchSelect = {
  id: true,
  branchId: true,
  batchNumber: true,
  lotNumber: true,
  manufactureDate: true,
  expiryDate: true,
  quantityReceived: true,
  quantityRemaining: true,
  unitCost: true,
  receivedAt: true,
  product: { select: { id: true, name: true, sku: true } },
  branch: { select: { id: true, code: true, name: true } },
} satisfies Prisma.StockBatchSelect;

export type BatchRecord = Prisma.StockBatchGetPayload<{ select: typeof batchSelect }>;

export const batchRepository = {
  async list(
    params: { where: Prisma.StockBatchWhereInput; skip: number; take: number },
    db: Db = prisma,
  ): Promise<{ items: BatchRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.stockBatch.findMany({
        where: params.where,
        select: batchSelect,
        orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }],
        skip: params.skip,
        take: params.take,
      }),
      db.stockBatch.count({ where: params.where }),
    ]);
    return { items, total };
  },
};
