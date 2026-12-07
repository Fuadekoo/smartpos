/** Dashboard and report endpoints: response types, query keys and fetchers. */
import { api } from "@/lib/api/client";

type Money = string;

export interface Period {
  from: string;
  to: string;
  timezone: string;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
export interface PeriodFigures {
  transactions: number;
  grossSales: Money;
  netRevenue: Money;
  returns: Money;
  averageBasket: Money;
  expenses: Money;
  grossProfit: Money | null;
  netProfit: Money | null;
}

export interface DashboardSummary {
  asOf: string;
  businessDate: string;
  timezone: string;
  branchId: string | null;
  today: PeriodFigures;
  monthToDate: PeriodFigures & { purchases: Money };
  inventory: {
    totalProducts: number;
    lowStock: number;
    outOfStock: number;
    stockValue: Money | null;
  };
  balances: {
    receivables: Money;
    customersOwing: number;
    payables: Money;
    suppliersOwed: number;
  } | null;
}

export interface SeriesRow {
  bucket: string;
  transactions: number;
  grossSales: Money;
  returns: Money;
  netRevenue: Money;
  taxCollected: Money;
  grossProfit: Money | null;
}

export interface SalesSeries {
  period: Period;
  groupBy: "day" | "week" | "month";
  columns: string[];
  /** One point per day, week or month in the range (empty buckets included). */
  series: SeriesRow[];
}

export interface BestSellers {
  period: Period;
  products: Array<{
    rank: number;
    productId: string;
    name: string;
    sku: string;
    category: string | null;
    quantity: string;
    revenue: Money;
  }>;
}

export interface RecentSale {
  id: string;
  invoiceNumber: string;
  status: string;
  paymentStatus: string;
  total: Money;
  items: number;
  branch: string;
  cashier: string;
  customer: string | null;
  completedAt: string | null;
}

export interface PaymentMethodRow {
  method: string;
  count: number;
  received: Money;
  refunded: Money;
  net: Money;
  sharePercent?: string;
}

export interface PaymentMethods {
  period: Period;
  total: Money;
  methods: Array<PaymentMethodRow & { sharePercent: string }>;
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
export interface SalesSummary {
  period: Period;
  sales: {
    transactions: number;
    grossSales: Money;
    discounts: Money;
    taxCollected: Money;
    returns: Money;
    returnCount: number;
    netRevenue: Money;
    averageBasket: Money;
    itemsSold: string;
    cancelledCount: number;
    cancelledValue: Money;
  };
  profit: {
    costOfGoodsSold: Money | null;
    grossProfit: Money | null;
    grossMarginPercent: string | null;
  };
  payments: PaymentMethodRow[];
}

export interface TableReport<Row> {
  period: Period;
  columns: string[];
  rows: Row[];
}

export interface ProductRow {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  quantity: string;
  transactions: number;
  revenue: Money;
  cost?: Money;
  profit?: Money;
  marginPercent?: string;
}

export interface CategoryRow {
  categoryId: string | null;
  category: string;
  parent: string | null;
  products: number;
  quantity: string;
  revenue: Money;
  sharePercent: string;
  cost?: Money;
  profit?: Money;
  marginPercent?: string;
}

export interface CashierRow {
  userId: string;
  cashier: string;
  transactions: number;
  grossSales: Money;
  netRevenue: Money;
  discounts: Money;
  averageBasket: Money;
  returnsCount: number;
  returnsValue: Money;
  cancelledCount: number;
}

export interface BranchRow {
  branchId: string;
  branch: string;
  transactions: number;
  grossSales: Money;
  returns: Money;
  netRevenue: Money;
  grossProfit?: Money;
  grossMarginPercent?: string;
}

export interface ExpenseReport extends TableReport<{
  categoryId: string;
  category: string;
  count: number;
  amount: Money;
  tax: Money;
  netOfTax: Money;
  sharePercent: string;
}> {
  totals: { count: number; amount: Money; tax: Money; netOfTax: Money };
}

export interface PurchaseReport extends TableReport<{
  supplierId: string;
  supplier: string;
  receipts: number;
  value: Money;
}> {
  totals: {
    receivedValue: Money;
    receipts: number;
    returnedValue: Money;
    netPurchases: Money;
    outstandingPayables: Money;
    suppliersOwed: number;
  };
}

export interface ProfitLoss {
  period: Period;
  revenue: { grossSales: Money; returns: Money; taxCollected: Money; netRevenue: Money };
  costOfGoodsSold: Money;
  grossProfit: Money;
  grossMarginPercent: string;
  operatingExpenses: { total: Money; byCategory: Array<{ category: string; amount: Money }> };
  stockAdjustments: { losses: Money; gains: Money; net: Money };
  netProfit: Money;
  netMarginPercent: string;
}

// ---------------------------------------------------------------------------
// Fetchers. `branchId: null` means "all branches I can access".
// ---------------------------------------------------------------------------
export interface RangeParams {
  from: string;
  to: string;
  branchId: string | null;
}

const scope = (branchId: string | null) => ({ branchId: branchId ?? undefined });

export const dashboardApi = {
  summary: (branchId: string | null) =>
    api.get<DashboardSummary>("/dashboard/summary", scope(branchId)),
  salesChart: (branchId: string | null, days: number) =>
    api.get<SalesSeries>("/dashboard/sales-chart", { ...scope(branchId), days }),
  bestSellers: (branchId: string | null, days: number, limit = 8) =>
    api.get<BestSellers>("/dashboard/best-sellers", { ...scope(branchId), days, limit }),
  recent: (branchId: string | null, limit = 8) =>
    api.get<RecentSale[]>("/dashboard/recent-transactions", { ...scope(branchId), limit }),
  paymentMethods: (branchId: string | null, days: number) =>
    api.get<PaymentMethods>("/dashboard/payment-methods", { ...scope(branchId), days }),
};

const range = (p: RangeParams) => ({ from: p.from, to: p.to, ...scope(p.branchId) });

export const reportsApi = {
  summary: (p: RangeParams) => api.get<SalesSummary>("/reports/sales-summary", range(p)),
  series: (p: RangeParams, groupBy: "day" | "week" | "month") =>
    api.get<SalesSeries>("/reports/sales-by-period", { ...range(p), groupBy }),
  products: (p: RangeParams, sortBy: "revenue" | "quantity" | "profit", limit = 100) =>
    api.get<TableReport<ProductRow>>("/reports/sales-by-product", { ...range(p), sortBy, limit }),
  categories: (p: RangeParams) =>
    api.get<TableReport<CategoryRow>>("/reports/sales-by-category", range(p)),
  cashiers: (p: RangeParams) =>
    api.get<TableReport<CashierRow>>("/reports/sales-by-cashier", range(p)),
  branches: (p: RangeParams) =>
    api.get<TableReport<BranchRow>>("/reports/sales-by-branch", range(p)),
  payments: (p: RangeParams) => api.get<PaymentMethods>("/reports/payment-methods", range(p)),
  expenses: (p: RangeParams) => api.get<ExpenseReport>("/reports/expenses", range(p)),
  purchases: (p: RangeParams) => api.get<PurchaseReport>("/reports/purchases", range(p)),
  profitLoss: (p: RangeParams) => api.get<ProfitLoss>("/reports/profit-loss", range(p)),

  /** CSV download of a table report (same filters as on screen). */
  exportCsv: (path: string, p: RangeParams, extra: Record<string, string | number> = {}) =>
    api.download(path, { ...range(p), ...extra, format: "csv" }, `${path.split("/").pop()}.csv`),
};
