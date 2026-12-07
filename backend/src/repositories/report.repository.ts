/**
 * Reporting queries (read-only, parameterised SQL).
 *
 * Every query takes a half-open UTC range [start, end) computed from business
 * dates, and an optional list of branch ids (null = all branches).
 * Sales count by completion time; returns by return time; cancelled sales are
 * excluded from sales figures (their stock and money were fully reversed).
 */
import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { Prisma } from '../generated/prisma/client.js';

export interface ReportScope {
  start: Date;
  end: Date;
  branchIds: string[] | null;
}

type Dec = Prisma.Decimal;

const SOLD = Prisma.sql`s."status"::text IN ('COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED')`;

function branchFilter(column: Prisma.Sql, branchIds: string[] | null): Prisma.Sql {
  return branchIds ? Prisma.sql`AND ${column} = ANY(${branchIds}::uuid[])` : Prisma.empty;
}

const inRange = (column: Prisma.Sql, scope: ReportScope) =>
  Prisma.sql`${column} >= ${scope.start} AND ${column} < ${scope.end}`;

/** Local business-time bucket for a UTC timestamp column. */
const bucket = (column: Prisma.Sql, unit: 'day' | 'week' | 'month') =>
  Prisma.sql`date_trunc(${unit}, (${column} AT TIME ZONE 'UTC') AT TIME ZONE ${env.BUSINESS_TIMEZONE})::date`;

/** Cost of returned goods that went back into stock, per return. */
const RESTOCKED_COST = Prisma.sql`
  LEFT JOIN (
    SELECT "saleReturnId", SUM("quantity" * "unitCost") AS cost
    FROM "sale_return_items" WHERE "restocked" = true GROUP BY 1
  ) rc ON rc."saleReturnId" = r."id"`;

export const reportRepository = {
  async salesTotals(scope: ReportScope, db: Db = prisma) {
    const rows = await db.$queryRaw<
      Array<{
        transactions: number;
        subtotal: Dec;
        discounts: Dec;
        tax: Dec;
        gross: Dec;
        cost: Dec;
      }>
    >`
      SELECT COUNT(*)::int AS "transactions",
             COALESCE(SUM(s."subtotal"), 0) AS "subtotal",
             COALESCE(SUM(s."discountTotal"), 0) AS "discounts",
             COALESCE(SUM(s."taxTotal"), 0) AS "tax",
             COALESCE(SUM(s."grandTotal"), 0) AS "gross",
             COALESCE(SUM(s."costTotal"), 0) AS "cost"
      FROM "sales" s
      WHERE ${SOLD} AND ${inRange(Prisma.sql`s."completedAt"`, scope)} ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}`;
    return rows[0]!;
  },

  async returnTotals(scope: ReportScope, db: Db = prisma) {
    const rows = await db.$queryRaw<
      Array<{ count: number; refund: Dec; tax: Dec; restockedCost: Dec }>
    >`
      SELECT COUNT(*)::int AS "count",
             COALESCE(SUM(r."totalRefund"), 0) AS "refund",
             COALESCE(SUM(r."taxTotal"), 0) AS "tax",
             COALESCE(SUM(rc.cost), 0) AS "restockedCost"
      FROM "sale_returns" r ${RESTOCKED_COST}
      WHERE ${inRange(Prisma.sql`r."createdAt"`, scope)} ${branchFilter(Prisma.sql`r."branchId"`, scope.branchIds)}`;
    return rows[0]!;
  },

  async itemsSold(scope: ReportScope, db: Db = prisma) {
    const rows = await db.$queryRaw<Array<{ sold: Dec; returned: Dec }>>`
      SELECT
        (SELECT COALESCE(SUM(si."quantity"), 0) FROM "sale_items" si JOIN "sales" s ON s."id" = si."saleId"
          WHERE ${SOLD} AND ${inRange(Prisma.sql`s."completedAt"`, scope)} ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}) AS "sold",
        (SELECT COALESCE(SUM(ri."quantity"), 0) FROM "sale_return_items" ri JOIN "sale_returns" r ON r."id" = ri."saleReturnId"
          WHERE ${inRange(Prisma.sql`r."createdAt"`, scope)} ${branchFilter(Prisma.sql`r."branchId"`, scope.branchIds)}) AS "returned"`;
    return rows[0]!;
  },

  async cancelled(scope: ReportScope, db: Db = prisma) {
    const rows = await db.$queryRaw<Array<{ count: number; value: Dec }>>`
      SELECT COUNT(*)::int AS "count", COALESCE(SUM(s."grandTotal"), 0) AS "value"
      FROM "sales" s
      WHERE s."status"::text = 'CANCELLED' AND ${inRange(Prisma.sql`s."cancelledAt"`, scope)}
        ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}`;
    return rows[0]!;
  },

  paymentsByMethod(scope: ReportScope, db: Db = prisma) {
    return db.$queryRaw<Array<{ method: string; direction: string; count: number; amount: Dec }>>`
      SELECT p."method"::text AS "method", p."direction"::text AS "direction", COUNT(*)::int AS "count", SUM(p."amount") AS "amount"
      FROM "payments" p JOIN "sales" s ON s."id" = p."saleId"
      WHERE p."status"::text = 'COMPLETED' AND ${inRange(Prisma.sql`p."paidAt"`, scope)}
        ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}
      GROUP BY 1, 2`;
  },

  /** Time series of sales and returns bucketed by business day/week/month. */
  salesSeries(scope: ReportScope, unit: 'day' | 'week' | 'month', db: Db = prisma) {
    return db.$queryRaw<
      Array<{
        bucket: Date;
        transactions: number;
        gross: Dec;
        tax: Dec;
        cost: Dec;
        refund: Dec;
        refundTax: Dec;
        restockedCost: Dec;
      }>
    >`
      WITH sold AS (
        SELECT ${bucket(Prisma.sql`s."completedAt"`, unit)} AS b, COUNT(*)::int AS tx,
               SUM(s."grandTotal") AS gross, SUM(s."taxTotal") AS tax, SUM(s."costTotal") AS cost
        FROM "sales" s
        WHERE ${SOLD} AND ${inRange(Prisma.sql`s."completedAt"`, scope)} ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), ret AS (
        SELECT ${bucket(Prisma.sql`r."createdAt"`, unit)} AS b,
               SUM(r."totalRefund") AS refund, SUM(r."taxTotal") AS tax, SUM(COALESCE(rc.cost, 0)) AS cost
        FROM "sale_returns" r ${RESTOCKED_COST}
        WHERE ${inRange(Prisma.sql`r."createdAt"`, scope)} ${branchFilter(Prisma.sql`r."branchId"`, scope.branchIds)}
        GROUP BY 1
      )
      SELECT COALESCE(sold.b, ret.b) AS "bucket",
             COALESCE(sold.tx, 0) AS "transactions",
             COALESCE(sold.gross, 0) AS "gross", COALESCE(sold.tax, 0) AS "tax", COALESCE(sold.cost, 0) AS "cost",
             COALESCE(ret.refund, 0) AS "refund", COALESCE(ret.tax, 0) AS "refundTax", COALESCE(ret.cost, 0) AS "restockedCost"
      FROM sold FULL OUTER JOIN ret ON ret.b = sold.b
      ORDER BY 1`;
  },

  /** Net quantity, revenue (excl. tax) and cost per product, sales minus returns. */
  productPerformance(
    scope: ReportScope,
    options: {
      categoryIds?: string[] | undefined;
      sort: 'revenue' | 'quantity' | 'profit';
      limit: number;
    },
    db: Db = prisma,
  ) {
    const categoryFilter = options.categoryIds?.length
      ? Prisma.sql`WHERE p."categoryId" = ANY(${options.categoryIds}::uuid[])`
      : Prisma.empty;
    const order = {
      revenue: Prisma.sql`"revenue" DESC`,
      quantity: Prisma.sql`"quantity" DESC`,
      profit: Prisma.sql`("revenue" - "cost") DESC`,
    }[options.sort];
    return db.$queryRaw<
      Array<{
        productId: string;
        name: string;
        sku: string;
        categoryId: string;
        categoryName: string;
        quantity: Dec;
        revenue: Dec;
        cost: Dec;
        transactions: number;
      }>
    >`
      WITH sold AS (
        SELECT si."productId", SUM(si."quantity") AS qty, SUM(si."lineTotal" - si."taxAmount") AS revenue,
               SUM(si."costTotal") AS cost, COUNT(DISTINCT si."saleId")::int AS tx
        FROM "sale_items" si JOIN "sales" s ON s."id" = si."saleId"
        WHERE ${SOLD} AND ${inRange(Prisma.sql`s."completedAt"`, scope)} ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), ret AS (
        SELECT ri."productId", SUM(ri."quantity") AS qty, SUM(ri."lineTotal" - ri."taxAmount") AS revenue,
               SUM(CASE WHEN ri."restocked" THEN ri."quantity" * ri."unitCost" ELSE 0 END) AS cost
        FROM "sale_return_items" ri JOIN "sale_returns" r ON r."id" = ri."saleReturnId"
        WHERE ${inRange(Prisma.sql`r."createdAt"`, scope)} ${branchFilter(Prisma.sql`r."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), ids AS (SELECT "productId" FROM sold UNION SELECT "productId" FROM ret)
      SELECT p."id" AS "productId", p."name", p."sku", c."id" AS "categoryId", c."name" AS "categoryName",
             COALESCE(sold.qty, 0) - COALESCE(ret.qty, 0) AS "quantity",
             COALESCE(sold.revenue, 0) - COALESCE(ret.revenue, 0) AS "revenue",
             COALESCE(sold.cost, 0) - COALESCE(ret.cost, 0) AS "cost",
             COALESCE(sold.tx, 0) AS "transactions"
      FROM ids
      JOIN "products" p ON p."id" = ids."productId"
      JOIN "categories" c ON c."id" = p."categoryId"
      LEFT JOIN sold ON sold."productId" = ids."productId"
      LEFT JOIN ret ON ret."productId" = ids."productId"
      ${categoryFilter}
      ORDER BY ${order}, p."name" ASC
      LIMIT ${options.limit}`;
  },

  /** Same as productPerformance, rolled up by product category. */
  categoryPerformance(scope: ReportScope, db: Db = prisma) {
    return db.$queryRaw<
      Array<{
        categoryId: string;
        categoryName: string;
        parentName: string | null;
        quantity: Dec;
        revenue: Dec;
        cost: Dec;
        products: number;
      }>
    >`
      WITH sold AS (
        SELECT si."productId", SUM(si."quantity") AS qty, SUM(si."lineTotal" - si."taxAmount") AS revenue, SUM(si."costTotal") AS cost
        FROM "sale_items" si JOIN "sales" s ON s."id" = si."saleId"
        WHERE ${SOLD} AND ${inRange(Prisma.sql`s."completedAt"`, scope)} ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), ret AS (
        SELECT ri."productId", SUM(ri."quantity") AS qty, SUM(ri."lineTotal" - ri."taxAmount") AS revenue,
               SUM(CASE WHEN ri."restocked" THEN ri."quantity" * ri."unitCost" ELSE 0 END) AS cost
        FROM "sale_return_items" ri JOIN "sale_returns" r ON r."id" = ri."saleReturnId"
        WHERE ${inRange(Prisma.sql`r."createdAt"`, scope)} ${branchFilter(Prisma.sql`r."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), ids AS (SELECT "productId" FROM sold UNION SELECT "productId" FROM ret)
      SELECT c."id" AS "categoryId", c."name" AS "categoryName", parent."name" AS "parentName",
             SUM(COALESCE(sold.qty, 0) - COALESCE(ret.qty, 0)) AS "quantity",
             SUM(COALESCE(sold.revenue, 0) - COALESCE(ret.revenue, 0)) AS "revenue",
             SUM(COALESCE(sold.cost, 0) - COALESCE(ret.cost, 0)) AS "cost",
             COUNT(DISTINCT p."id")::int AS "products"
      FROM ids
      JOIN "products" p ON p."id" = ids."productId"
      JOIN "categories" c ON c."id" = p."categoryId"
      LEFT JOIN "categories" parent ON parent."id" = c."parentId"
      LEFT JOIN sold ON sold."productId" = ids."productId"
      LEFT JOIN ret ON ret."productId" = ids."productId"
      GROUP BY c."id", c."name", parent."name"
      ORDER BY "revenue" DESC`;
  },

  cashierPerformance(scope: ReportScope, db: Db = prisma) {
    return db.$queryRaw<
      Array<{
        userId: string;
        firstName: string;
        lastName: string;
        transactions: number;
        gross: Dec;
        tax: Dec;
        discounts: Dec;
        cost: Dec;
        returnsCount: number;
        returnsValue: Dec;
        cancelledCount: number;
      }>
    >`
      WITH sold AS (
        SELECT s."cashierId" AS uid, COUNT(*)::int AS tx, SUM(s."grandTotal") AS gross, SUM(s."taxTotal") AS tax,
               SUM(s."discountTotal") AS disc, SUM(s."costTotal") AS cost
        FROM "sales" s
        WHERE ${SOLD} AND ${inRange(Prisma.sql`s."completedAt"`, scope)} ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), ret AS (
        SELECT r."processedById" AS uid, COUNT(*)::int AS cnt, SUM(r."totalRefund") AS value
        FROM "sale_returns" r
        WHERE ${inRange(Prisma.sql`r."createdAt"`, scope)} ${branchFilter(Prisma.sql`r."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), can AS (
        SELECT s."cashierId" AS uid, COUNT(*)::int AS cnt
        FROM "sales" s
        WHERE s."status"::text = 'CANCELLED' AND ${inRange(Prisma.sql`s."cancelledAt"`, scope)}
          ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), ids AS (SELECT uid FROM sold UNION SELECT uid FROM ret UNION SELECT uid FROM can)
      SELECT u."id" AS "userId", u."firstName", u."lastName",
             COALESCE(sold.tx, 0) AS "transactions", COALESCE(sold.gross, 0) AS "gross", COALESCE(sold.tax, 0) AS "tax",
             COALESCE(sold.disc, 0) AS "discounts", COALESCE(sold.cost, 0) AS "cost",
             COALESCE(ret.cnt, 0) AS "returnsCount", COALESCE(ret.value, 0) AS "returnsValue",
             COALESCE(can.cnt, 0) AS "cancelledCount"
      FROM ids JOIN "users" u ON u."id" = ids.uid
      LEFT JOIN sold ON sold.uid = ids.uid
      LEFT JOIN ret ON ret.uid = ids.uid
      LEFT JOIN can ON can.uid = ids.uid
      ORDER BY "gross" DESC`;
  },

  branchPerformance(scope: ReportScope, db: Db = prisma) {
    return db.$queryRaw<
      Array<{
        branchId: string;
        code: string;
        name: string;
        transactions: number;
        gross: Dec;
        tax: Dec;
        cost: Dec;
        refund: Dec;
        refundTax: Dec;
        restockedCost: Dec;
      }>
    >`
      WITH sold AS (
        SELECT s."branchId" AS bid, COUNT(*)::int AS tx, SUM(s."grandTotal") AS gross, SUM(s."taxTotal") AS tax, SUM(s."costTotal") AS cost
        FROM "sales" s
        WHERE ${SOLD} AND ${inRange(Prisma.sql`s."completedAt"`, scope)} ${branchFilter(Prisma.sql`s."branchId"`, scope.branchIds)}
        GROUP BY 1
      ), ret AS (
        SELECT r."branchId" AS bid, SUM(r."totalRefund") AS refund, SUM(r."taxTotal") AS tax, SUM(COALESCE(rc.cost, 0)) AS cost
        FROM "sale_returns" r ${RESTOCKED_COST}
        WHERE ${inRange(Prisma.sql`r."createdAt"`, scope)} ${branchFilter(Prisma.sql`r."branchId"`, scope.branchIds)}
        GROUP BY 1
      )
      SELECT b."id" AS "branchId", b."code", b."name",
             COALESCE(sold.tx, 0) AS "transactions", COALESCE(sold.gross, 0) AS "gross", COALESCE(sold.tax, 0) AS "tax",
             COALESCE(sold.cost, 0) AS "cost", COALESCE(ret.refund, 0) AS "refund", COALESCE(ret.tax, 0) AS "refundTax",
             COALESCE(ret.cost, 0) AS "restockedCost"
      FROM "branches" b
      LEFT JOIN sold ON sold.bid = b."id"
      LEFT JOIN ret ON ret.bid = b."id"
      WHERE (sold.bid IS NOT NULL OR ret.bid IS NOT NULL) ${branchFilter(Prisma.sql`b."id"`, scope.branchIds)}
      ORDER BY "gross" DESC`;
  },

  /** Operating expenses (excluding recoverable tax) by category, by expense date. */
  expensesByCategory(
    fromDate: string,
    toDate: string,
    branchIds: string[] | null,
    db: Db = prisma,
  ) {
    return db.$queryRaw<
      Array<{ categoryId: string; name: string; count: number; amount: Dec; tax: Dec }>
    >`
      SELECT c."id" AS "categoryId", c."name", COUNT(*)::int AS "count",
             SUM(e."amount") AS "amount", SUM(e."taxAmount") AS "tax"
      FROM "expenses" e JOIN "expense_categories" c ON c."id" = e."categoryId"
      WHERE e."isVoided" = false AND e."expenseDate" >= ${fromDate}::date AND e."expenseDate" <= ${toDate}::date
        ${branchFilter(Prisma.sql`e."branchId"`, branchIds)}
      GROUP BY 1, 2
      ORDER BY "amount" DESC`;
  },

  /** Stock gains/losses from adjustments (damage, expiry, theft, count differences). */
  stockAdjustments(scope: ReportScope, db: Db = prisma) {
    return db.$queryRaw<Array<{ type: string; quantity: Dec; value: Dec }>>`
      SELECT m."type"::text AS "type", SUM(m."quantityChange") AS "quantity", SUM(m."totalCost") AS "value"
      FROM "stock_movements" m
      WHERE m."referenceType"::text = 'STOCK_ADJUSTMENT'
        AND ${inRange(Prisma.sql`m."createdAt"`, scope)} ${branchFilter(Prisma.sql`m."branchId"`, scope.branchIds)}
      GROUP BY 1`;
  },

  async purchasesReceived(scope: ReportScope, db: Db = prisma) {
    const [bySupplier, returns] = await Promise.all([
      db.$queryRaw<
        Array<{ supplierId: string; code: string; name: string; receipts: number; value: Dec }>
      >`
        SELECT sp."id" AS "supplierId", sp."code", sp."name", COUNT(g."id")::int AS "receipts", SUM(g."totalCost") AS "value"
        FROM "goods_receipts" g
        JOIN "purchases" p ON p."id" = g."purchaseId"
        JOIN "suppliers" sp ON sp."id" = p."supplierId"
        WHERE ${inRange(Prisma.sql`g."receivedAt"`, scope)} ${branchFilter(Prisma.sql`g."branchId"`, scope.branchIds)}
        GROUP BY 1, 2, 3
        ORDER BY "value" DESC`,
      db.$queryRaw<Array<{ value: Dec; count: number }>>`
        SELECT COALESCE(SUM(pr."totalAmount"), 0) AS "value", COUNT(*)::int AS "count"
        FROM "purchase_returns" pr
        WHERE ${inRange(Prisma.sql`pr."createdAt"`, scope)} ${branchFilter(Prisma.sql`pr."branchId"`, scope.branchIds)}`,
    ]);
    return { bySupplier, returns: returns[0]! };
  },

  async balances(db: Db = prisma) {
    const rows = await db.$queryRaw<
      Array<{ receivables: Dec; customersOwing: number; payables: Dec; suppliersOwed: number }>
    >`
      SELECT
        (SELECT COALESCE(SUM("currentBalance"), 0) FROM "customers" WHERE "currentBalance" > 0 AND "deletedAt" IS NULL) AS "receivables",
        (SELECT COUNT(*)::int FROM "customers" WHERE "currentBalance" > 0 AND "deletedAt" IS NULL) AS "customersOwing",
        (SELECT COALESCE(SUM("currentBalance"), 0) FROM "suppliers" WHERE "currentBalance" > 0 AND "deletedAt" IS NULL) AS "payables",
        (SELECT COUNT(*)::int FROM "suppliers" WHERE "currentBalance" > 0 AND "deletedAt" IS NULL) AS "suppliersOwed"`;
    return rows[0]!;
  },

  activeProductCount: (db: Db = prisma) =>
    db.product.count({ where: { isActive: true, deletedAt: null } }),

  recentSales(branchIds: string[] | null, limit: number, db: Db = prisma) {
    return db.sale.findMany({
      where: { status: { not: 'HELD' }, ...(branchIds ? { branchId: { in: branchIds } } : {}) },
      orderBy: [{ completedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: limit,
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        paymentStatus: true,
        grandTotal: true,
        completedAt: true,
        branch: { select: { code: true } },
        cashier: { select: { firstName: true, lastName: true } },
        customer: { select: { name: true } },
        _count: { select: { items: true } },
      },
    });
  },
};
