/**
 * Dashboard figures. Uses the same definitions as the reports (see
 * report.service.ts) for "today" and "month to date" in business time.
 */
import { env } from '../config/env.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { inventoryRepository } from '../repositories/inventory.repository.js';
import { reportRepository, type ReportScope } from '../repositories/report.repository.js';
import type { AuthUser } from '../types/auth.js';
import { formatMoney, formatQuantity, sum, toDecimal, ZERO } from '../utils/decimal.js';
import { addDays, businessDate, businessMonthStart, businessRangeUtc } from '../utils/time.js';
import {
  canSeeFinancials,
  computeSalesFigures,
  reportBranches,
  reportService,
} from './report.service.js';

async function periodFigures(
  scope: ReportScope,
  fromDate: string,
  toDate: string,
  financial: boolean,
) {
  const [sales, returns, expenses, adjustments] = await Promise.all([
    reportRepository.salesTotals(scope),
    reportRepository.returnTotals(scope),
    reportRepository.expensesByCategory(fromDate, toDate, scope.branchIds),
    reportRepository.stockAdjustments(scope),
  ]);
  const f = computeSalesFigures(sales, returns);
  const opex = sum(expenses.map((e) => toDecimal(e.amount).minus(e.tax)));
  const netStockLoss = sum(
    adjustments.map((a) =>
      toDecimal(a.quantity).isNegative() ? toDecimal(a.value) : toDecimal(a.value).negated(),
    ),
  );
  return {
    transactions: sales.transactions,
    grossSales: formatMoney(f.gross),
    netRevenue: formatMoney(f.netRevenue),
    returns: formatMoney(f.refunds),
    averageBasket: formatMoney(f.averageBasket),
    expenses: formatMoney(opex),
    grossProfit: financial ? formatMoney(f.grossProfit) : null,
    netProfit: financial ? formatMoney(f.grossProfit.minus(opex).minus(netStockLoss)) : null,
  };
}

/** Branch ids to aggregate stock indicators over. */
async function branchList(branchIds: string[] | null): Promise<string[]> {
  if (branchIds) return branchIds;
  return branchRepository.activeIds();
}

export const dashboardService = {
  async summary(branchId: string | undefined, actor: AuthUser) {
    const financial = canSeeFinancials(actor);
    const branchIds = reportBranches(actor, branchId);
    const today = businessDate();
    const monthStart = businessMonthStart();
    const todayScope = { ...businessRangeUtc(today, today), branchIds };
    const monthScope = { ...businessRangeUtc(monthStart, today), branchIds };

    const branches = await branchList(branchIds);
    const [todayFigures, monthFigures, purchases, statusCounts, valuation, products, balances] =
      await Promise.all([
        periodFigures(todayScope, today, today, financial),
        periodFigures(monthScope, monthStart, today, financial),
        reportRepository.purchasesReceived(monthScope),
        Promise.all(branches.map((id) => inventoryRepository.statusCounts(id))),
        financial ? inventoryRepository.valuationByBranch(branchIds) : Promise.resolve([]),
        reportRepository.activeProductCount(),
        financial ? reportRepository.balances() : Promise.resolve(null),
      ]);

    return {
      asOf: new Date(),
      businessDate: today,
      timezone: env.BUSINESS_TIMEZONE,
      branchId: branchId ?? null,
      today: todayFigures,
      monthToDate: {
        ...monthFigures,
        purchases: formatMoney(
          sum(purchases.bySupplier.map((s) => s.value)).minus(purchases.returns.value),
        ),
      },
      inventory: {
        totalProducts: products,
        lowStock: statusCounts.reduce((n, c) => n + c.lowStock, 0),
        outOfStock: statusCounts.reduce((n, c) => n + c.outOfStock, 0),
        stockValue: financial ? formatMoney(sum(valuation.map((v) => v.value ?? ZERO))) : null,
      },
      balances: balances
        ? {
            receivables: formatMoney(balances.receivables),
            customersOwing: balances.customersOwing,
            payables: formatMoney(balances.payables),
            suppliersOwed: balances.suppliersOwed,
          }
        : null,
    };
  },

  async salesChart(branchId: string | undefined, days: number, actor: AuthUser) {
    const to = businessDate();
    return reportService.salesSeries(
      { from: addDays(to, -(days - 1)), to, branchId, groupBy: 'day', format: 'json' },
      actor,
    );
  },

  async bestSellers(branchId: string | undefined, days: number, limit: number, actor: AuthUser) {
    const to = businessDate();
    const from = addDays(to, -(days - 1));
    const scope = { ...businessRangeUtc(from, to), branchIds: reportBranches(actor, branchId) };
    const rows = await reportRepository.productPerformance(scope, { sort: 'quantity', limit });
    return {
      period: { from, to, timezone: env.BUSINESS_TIMEZONE },
      products: rows.map((r, index) => ({
        rank: index + 1,
        productId: r.productId,
        name: r.name,
        sku: r.sku,
        category: r.categoryName,
        quantity: formatQuantity(r.quantity),
        revenue: formatMoney(r.revenue),
      })),
    };
  },

  async recentTransactions(branchId: string | undefined, limit: number, actor: AuthUser) {
    const rows = await reportRepository.recentSales(reportBranches(actor, branchId), limit);
    return rows.map((s) => ({
      id: s.id,
      invoiceNumber: s.invoiceNumber,
      status: s.status,
      paymentStatus: s.paymentStatus,
      total: formatMoney(s.grandTotal),
      items: s._count.items,
      branch: s.branch.code,
      cashier: `${s.cashier.firstName} ${s.cashier.lastName}`,
      customer: s.customer?.name ?? null,
      completedAt: s.completedAt,
    }));
  },

  async paymentMethods(branchId: string | undefined, days: number, actor: AuthUser) {
    const to = businessDate();
    return reportService.paymentMethods({ from: addDays(to, -(days - 1)), to, branchId }, actor);
  },
};
