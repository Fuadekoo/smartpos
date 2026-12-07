/**
 * Reports. Financial definitions (applied consistently everywhere):
 *  - Gross sales      = Σ completed sales incl. VAT, after discounts
 *  - Tax collected    = VAT on sales − VAT refunded on returns
 *  - Net revenue      = (gross sales − VAT) − (refunds − refunded VAT)
 *  - COGS             = cost recorded at sale − cost of restocked returns
 *  - Gross profit     = net revenue − COGS
 *  - Net profit       = gross profit − operating expenses (excl. recoverable tax)
 *                       − net stock losses (damage, expiry, theft, count diffs)
 * Sales count on their completion date; returns on their return date; dates
 * are business days in env.BUSINESS_TIMEZONE. Cancelled sales are excluded.
 * Cost/profit figures require reports:financial.
 */
import { env } from '../config/env.js';
import { PERMISSIONS } from '../constants/permissions.js';
import type { Prisma } from '../generated/prisma/client.js';
import { reportRepository, type ReportScope } from '../repositories/report.repository.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess } from '../utils/branchAccess.js';
import { toCsv } from '../utils/csv.js';
import {
  Decimal,
  formatMoney,
  formatQuantity,
  ONE_HUNDRED,
  sum,
  toDecimal,
  ZERO,
} from '../utils/decimal.js';
import {
  addDays,
  businessDate,
  businessMonthStart,
  businessRangeUtc,
  daysBetween,
} from '../utils/time.js';
import type {
  ProductReportQuery,
  RangeQuery,
  SeriesQuery,
  TableReportQuery,
} from '../validators/report.validator.js';
import { categoryService } from './category.service.js';

type Dec = Prisma.Decimal;

export const canSeeFinancials = (actor: AuthUser) =>
  actor.isAdmin || actor.permissions.has(PERMISSIONS.REPORTS_FINANCIAL);

/** Branches a report covers: one requested branch, or all the user may see (null = all). */
export function reportBranches(actor: AuthUser, branchId?: string): string[] | null {
  if (branchId) {
    assertBranchAccess(actor, branchId);
    return [branchId];
  }
  return actor.hasAllBranchAccess ? null : [...actor.branchIds];
}

export interface ResolvedPeriod {
  from: string;
  to: string;
  scope: ReportScope;
}

export function resolvePeriod(
  actor: AuthUser,
  query: { from?: string | undefined; to?: string | undefined; branchId?: string | undefined },
): ResolvedPeriod {
  const to = query.to ?? businessDate();
  const from = query.from ?? (query.to ? `${to.slice(0, 7)}-01` : businessMonthStart());
  if (from > to) throw AppError.badRequest('from must be on or before to');
  return {
    from,
    to,
    scope: { ...businessRangeUtc(from, to), branchIds: reportBranches(actor, query.branchId) },
  };
}

const percent = (part: Decimal, whole: Decimal) =>
  whole.isZero() ? '0.00' : part.times(ONE_HUNDRED).dividedBy(whole).toFixed(2);

/** Core sales math shared by the summary, dashboard and P&L. */
export function computeSalesFigures(
  sales: { transactions: number; gross: Dec; tax: Dec; cost: Dec; discounts?: Dec },
  returns: { refund: Dec; tax: Dec; restockedCost: Dec },
) {
  const gross = toDecimal(sales.gross);
  const taxCollected = toDecimal(sales.tax).minus(returns.tax);
  const netRevenue = gross.minus(sales.tax).minus(toDecimal(returns.refund).minus(returns.tax));
  const cogs = toDecimal(sales.cost).minus(returns.restockedCost);
  const grossProfit = netRevenue.minus(cogs);
  return {
    gross,
    taxCollected,
    refunds: toDecimal(returns.refund),
    netRevenue,
    cogs,
    grossProfit,
    grossMargin: percent(grossProfit, netRevenue),
    averageBasket: sales.transactions ? gross.dividedBy(sales.transactions) : ZERO,
  };
}

function paymentRows(
  rows: Array<{ method: string; direction: string; count: number; amount: Dec }>,
) {
  const byMethod = new Map<string, { count: number; received: Decimal; refunded: Decimal }>();
  for (const row of rows) {
    const entry = byMethod.get(row.method) ?? { count: 0, received: ZERO, refunded: ZERO };
    if (row.direction === 'PAYMENT') {
      entry.count += row.count;
      entry.received = entry.received.plus(row.amount);
    } else {
      entry.refunded = entry.refunded.plus(row.amount);
    }
    byMethod.set(row.method, entry);
  }
  return [...byMethod.entries()]
    .map(([method, v]) => ({
      method,
      count: v.count,
      received: formatMoney(v.received),
      refunded: formatMoney(v.refunded),
      net: formatMoney(v.received.minus(v.refunded)),
    }))
    .sort((a, b) => Number(b.net) - Number(a.net));
}

/** Expands sparse SQL buckets into a continuous series (charts need empty days too). */
function fillBuckets<T extends { bucket: string }>(
  rows: T[],
  from: string,
  to: string,
  unit: 'day' | 'week' | 'month',
  empty: (bucket: string) => T,
): T[] {
  const byKey = new Map(rows.map((r) => [r.bucket, r]));
  const keys: string[] = [];
  if (unit === 'day') {
    for (let d = from; d <= to; d = addDays(d, 1)) keys.push(d);
  } else if (unit === 'week') {
    const start = new Date(`${from}T00:00:00Z`);
    const monday = addDays(from, -((start.getUTCDay() + 6) % 7));
    for (let d = monday; d <= to; d = addDays(d, 7)) keys.push(d);
  } else {
    for (let d = `${from.slice(0, 7)}-01`; d <= to;) {
      keys.push(d);
      const [y, m] = d.split('-').map(Number) as [number, number];
      d = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    }
  }
  return keys.map((k) => byKey.get(k) ?? empty(k));
}

export interface TableResult {
  rows: Array<Record<string, unknown>>;
  columns: string[];
}

export function asCsv(result: TableResult): string {
  return toCsv(result.columns, result.rows);
}

const period = (p: ResolvedPeriod) => ({ from: p.from, to: p.to, timezone: env.BUSINESS_TIMEZONE });

export const reportService = {
  async salesSummary(query: RangeQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const [sales, returns, items, cancelled, payments] = await Promise.all([
      reportRepository.salesTotals(p.scope),
      reportRepository.returnTotals(p.scope),
      reportRepository.itemsSold(p.scope),
      reportRepository.cancelled(p.scope),
      reportRepository.paymentsByMethod(p.scope),
    ]);
    const f = computeSalesFigures(sales, returns);
    const financial = canSeeFinancials(actor);
    return {
      period: period(p),
      sales: {
        transactions: sales.transactions,
        grossSales: formatMoney(f.gross),
        discounts: formatMoney(sales.discounts),
        taxCollected: formatMoney(f.taxCollected),
        returns: formatMoney(f.refunds),
        returnCount: returns.count,
        netRevenue: formatMoney(f.netRevenue),
        averageBasket: formatMoney(f.averageBasket),
        itemsSold: formatQuantity(toDecimal(items.sold).minus(items.returned)),
        cancelledCount: cancelled.count,
        cancelledValue: formatMoney(cancelled.value),
      },
      profit: {
        costOfGoodsSold: financial ? formatMoney(f.cogs) : null,
        grossProfit: financial ? formatMoney(f.grossProfit) : null,
        grossMarginPercent: financial ? f.grossMargin : null,
      },
      payments: paymentRows(payments),
    };
  },

  async salesSeries(query: SeriesQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    if (query.groupBy === 'day' && daysBetween(p.from, p.to) > 400) {
      throw AppError.badRequest('Use groupBy=week or month for ranges longer than 400 days');
    }
    const financial = canSeeFinancials(actor);
    const rows = await reportRepository.salesSeries(p.scope, query.groupBy);
    const mapped = rows.map((r) => {
      const f = computeSalesFigures(r, {
        refund: r.refund,
        tax: r.refundTax,
        restockedCost: r.restockedCost,
      });
      return {
        bucket: r.bucket.toISOString().slice(0, 10),
        transactions: r.transactions,
        grossSales: formatMoney(f.gross),
        returns: formatMoney(f.refunds),
        netRevenue: formatMoney(f.netRevenue),
        taxCollected: formatMoney(f.taxCollected),
        grossProfit: financial ? formatMoney(f.grossProfit) : null,
      };
    });
    const series = fillBuckets(mapped, p.from, p.to, query.groupBy, (bucket) => ({
      bucket,
      transactions: 0,
      grossSales: '0.00',
      returns: '0.00',
      netRevenue: '0.00',
      taxCollected: '0.00',
      grossProfit: financial ? '0.00' : null,
    }));
    return {
      period: period(p),
      groupBy: query.groupBy,
      series,
      columns: [
        'bucket',
        'transactions',
        'grossSales',
        'returns',
        'netRevenue',
        'taxCollected',
        ...(financial ? ['grossProfit'] : []),
      ],
    };
  },

  async salesByProduct(query: ProductReportQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const financial = canSeeFinancials(actor);
    if (query.sortBy === 'profit' && !financial)
      throw AppError.forbidden('Sorting by profit requires reports:financial');
    const categoryIds = query.categoryId
      ? await categoryService.descendantIds(query.categoryId)
      : undefined;
    const rows = await reportRepository.productPerformance(p.scope, {
      categoryIds,
      sort: query.sortBy,
      limit: query.limit,
    });
    return {
      period: period(p),
      columns: [
        'sku',
        'name',
        'category',
        'quantity',
        'transactions',
        'revenue',
        ...(financial ? ['cost', 'profit', 'marginPercent'] : []),
      ],
      rows: rows.map((r) => {
        const revenue = toDecimal(r.revenue);
        const cost = toDecimal(r.cost);
        return {
          productId: r.productId,
          sku: r.sku,
          name: r.name,
          category: r.categoryName,
          quantity: formatQuantity(r.quantity),
          transactions: r.transactions,
          revenue: formatMoney(revenue),
          ...(financial
            ? {
                cost: formatMoney(cost),
                profit: formatMoney(revenue.minus(cost)),
                marginPercent: percent(revenue.minus(cost), revenue),
              }
            : {}),
        };
      }),
    };
  },

  async salesByCategory(query: TableReportQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const financial = canSeeFinancials(actor);
    const rows = await reportRepository.categoryPerformance(p.scope);
    const total = sum(rows.map((r) => r.revenue));
    return {
      period: period(p),
      columns: [
        'category',
        'parent',
        'products',
        'quantity',
        'revenue',
        'sharePercent',
        ...(financial ? ['cost', 'profit', 'marginPercent'] : []),
      ],
      rows: rows.map((r) => {
        const revenue = toDecimal(r.revenue);
        const cost = toDecimal(r.cost);
        return {
          categoryId: r.categoryId,
          category: r.categoryName,
          parent: r.parentName,
          products: r.products,
          quantity: formatQuantity(r.quantity),
          revenue: formatMoney(revenue),
          sharePercent: percent(revenue, total),
          ...(financial
            ? {
                cost: formatMoney(cost),
                profit: formatMoney(revenue.minus(cost)),
                marginPercent: percent(revenue.minus(cost), revenue),
              }
            : {}),
        };
      }),
    };
  },

  async salesByCashier(query: TableReportQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const financial = canSeeFinancials(actor);
    const rows = await reportRepository.cashierPerformance(p.scope);
    return {
      period: period(p),
      columns: [
        'cashier',
        'transactions',
        'grossSales',
        'netRevenue',
        'discounts',
        'averageBasket',
        'returnsCount',
        'returnsValue',
        'cancelledCount',
        ...(financial ? ['grossProfit'] : []),
      ],
      rows: rows.map((r) => {
        const gross = toDecimal(r.gross);
        const net = gross.minus(r.tax);
        return {
          userId: r.userId,
          cashier: `${r.firstName} ${r.lastName}`,
          transactions: r.transactions,
          grossSales: formatMoney(gross),
          netRevenue: formatMoney(net),
          discounts: formatMoney(r.discounts),
          averageBasket: formatMoney(r.transactions ? gross.dividedBy(r.transactions) : ZERO),
          returnsCount: r.returnsCount,
          returnsValue: formatMoney(r.returnsValue),
          cancelledCount: r.cancelledCount,
          ...(financial ? { grossProfit: formatMoney(net.minus(r.cost)) } : {}),
        };
      }),
    };
  },

  async salesByBranch(query: TableReportQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const financial = canSeeFinancials(actor);
    const rows = await reportRepository.branchPerformance(p.scope);
    return {
      period: period(p),
      columns: [
        'branch',
        'transactions',
        'grossSales',
        'returns',
        'netRevenue',
        ...(financial ? ['grossProfit', 'grossMarginPercent'] : []),
      ],
      rows: rows.map((r) => {
        const f = computeSalesFigures(r, {
          refund: r.refund,
          tax: r.refundTax,
          restockedCost: r.restockedCost,
        });
        return {
          branchId: r.branchId,
          branch: `${r.code} - ${r.name}`,
          transactions: r.transactions,
          grossSales: formatMoney(f.gross),
          returns: formatMoney(f.refunds),
          netRevenue: formatMoney(f.netRevenue),
          ...(financial
            ? { grossProfit: formatMoney(f.grossProfit), grossMarginPercent: f.grossMargin }
            : {}),
        };
      }),
    };
  },

  async paymentMethods(query: RangeQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const rows = paymentRows(await reportRepository.paymentsByMethod(p.scope));
    const total = sum(rows.map((r) => r.net));
    return {
      period: period(p),
      total: formatMoney(total),
      methods: rows.map((r) => ({ ...r, sharePercent: percent(toDecimal(r.net), total) })),
    };
  },

  async expenses(query: TableReportQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const rows = await reportRepository.expensesByCategory(p.from, p.to, p.scope.branchIds);
    const totalNet = sum(rows.map((r) => toDecimal(r.amount).minus(r.tax)));
    return {
      period: period(p),
      totals: {
        count: rows.reduce((n, r) => n + r.count, 0),
        amount: formatMoney(sum(rows.map((r) => r.amount))),
        tax: formatMoney(sum(rows.map((r) => r.tax))),
        netOfTax: formatMoney(totalNet),
      },
      columns: ['category', 'count', 'amount', 'tax', 'netOfTax', 'sharePercent'],
      rows: rows.map((r) => {
        const net = toDecimal(r.amount).minus(r.tax);
        return {
          categoryId: r.categoryId,
          category: r.name,
          count: r.count,
          amount: formatMoney(r.amount),
          tax: formatMoney(r.tax),
          netOfTax: formatMoney(net),
          sharePercent: percent(net, totalNet),
        };
      }),
    };
  },

  async purchases(query: TableReportQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const [{ bySupplier, returns }, balances] = await Promise.all([
      reportRepository.purchasesReceived(p.scope),
      reportRepository.balances(),
    ]);
    const received = sum(bySupplier.map((s) => s.value));
    return {
      period: period(p),
      totals: {
        receivedValue: formatMoney(received),
        receipts: bySupplier.reduce((n, s) => n + s.receipts, 0),
        returnedValue: formatMoney(returns.value),
        netPurchases: formatMoney(received.minus(returns.value)),
        outstandingPayables: formatMoney(balances.payables),
        suppliersOwed: balances.suppliersOwed,
      },
      columns: ['supplier', 'receipts', 'value'],
      rows: bySupplier.map((s) => ({
        supplierId: s.supplierId,
        supplier: `${s.code} - ${s.name}`,
        receipts: s.receipts,
        value: formatMoney(s.value),
      })),
    };
  },

  /** Profit & loss statement (requires reports:financial). */
  async profitLoss(query: RangeQuery, actor: AuthUser) {
    const p = resolvePeriod(actor, query);
    const [sales, returns, expenses, adjustments] = await Promise.all([
      reportRepository.salesTotals(p.scope),
      reportRepository.returnTotals(p.scope),
      reportRepository.expensesByCategory(p.from, p.to, p.scope.branchIds),
      reportRepository.stockAdjustments(p.scope),
    ]);
    const f = computeSalesFigures(sales, returns);
    const opex = sum(expenses.map((e) => toDecimal(e.amount).minus(e.tax)));
    const losses = sum(
      adjustments.filter((a) => toDecimal(a.quantity).isNegative()).map((a) => a.value),
    );
    const gains = sum(
      adjustments.filter((a) => toDecimal(a.quantity).greaterThan(0)).map((a) => a.value),
    );
    const netStockLoss = losses.minus(gains);
    const netProfit = f.grossProfit.minus(opex).minus(netStockLoss);
    return {
      period: period(p),
      revenue: {
        grossSales: formatMoney(f.gross),
        returns: formatMoney(f.refunds),
        taxCollected: formatMoney(f.taxCollected),
        netRevenue: formatMoney(f.netRevenue),
      },
      costOfGoodsSold: formatMoney(f.cogs),
      grossProfit: formatMoney(f.grossProfit),
      grossMarginPercent: f.grossMargin,
      operatingExpenses: {
        total: formatMoney(opex),
        byCategory: expenses.map((e) => ({
          category: e.name,
          amount: formatMoney(toDecimal(e.amount).minus(e.tax)),
        })),
      },
      stockAdjustments: {
        losses: formatMoney(losses),
        gains: formatMoney(gains),
        net: formatMoney(netStockLoss),
      },
      netProfit: formatMoney(netProfit),
      netMarginPercent: percent(netProfit, f.netRevenue),
    };
  },
};
