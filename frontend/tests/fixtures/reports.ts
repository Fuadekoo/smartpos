/** Realistic API responses (shapes copied from the backend's report services). */
import type {
  BestSellers,
  DashboardSummary,
  PaymentMethods,
  ProfitLoss,
  RecentSale,
  SalesSeries,
  SalesSummary,
  TableReport,
  ProductRow,
} from "@/lib/api/reports";

const period = { from: "2026-11-01", to: "2026-11-20", timezone: "Africa/Addis_Ababa" };

export const dashboardSummary: DashboardSummary = {
  asOf: "2026-11-20T09:00:00.000Z",
  businessDate: "2026-11-20",
  timezone: "Africa/Addis_Ababa",
  branchId: "branch-1",
  today: {
    transactions: 42,
    grossSales: "15230.50",
    netRevenue: "13243.91",
    returns: "120.00",
    averageBasket: "362.63",
    expenses: "500.00",
    grossProfit: "3120.40",
    netProfit: "2620.40",
  },
  monthToDate: {
    transactions: 812,
    grossSales: "301200.00",
    netRevenue: "261913.04",
    returns: "2300.00",
    averageBasket: "370.94",
    expenses: "18000.00",
    grossProfit: "61000.00",
    netProfit: "43000.00",
    purchases: "150000.00",
  },
  inventory: { totalProducts: 21, lowStock: 3, outOfStock: 1, stockValue: "98000.00" },
  balances: { receivables: "4500.00", customersOwing: 3, payables: "22000.00", suppliersOwed: 2 },
};

export const salesSeries: SalesSeries = {
  period,
  groupBy: "day",
  columns: [
    "bucket",
    "transactions",
    "grossSales",
    "returns",
    "netRevenue",
    "taxCollected",
    "grossProfit",
  ],
  series: [
    {
      bucket: "2026-11-18",
      transactions: 30,
      grossSales: "11000.00",
      returns: "0.00",
      netRevenue: "9565.22",
      taxCollected: "1434.78",
      grossProfit: "2100.00",
    },
    {
      bucket: "2026-11-19",
      transactions: 0,
      grossSales: "0.00",
      returns: "0.00",
      netRevenue: "0.00",
      taxCollected: "0.00",
      grossProfit: "0.00",
    },
    {
      bucket: "2026-11-20",
      transactions: 42,
      grossSales: "15230.50",
      returns: "120.00",
      netRevenue: "13243.91",
      taxCollected: "1866.59",
      grossProfit: "3120.40",
    },
  ],
};

export const paymentMethods: PaymentMethods = {
  period,
  total: "26230.50",
  methods: [
    {
      method: "CASH",
      count: 50,
      received: "18000.00",
      refunded: "120.00",
      net: "17880.00",
      sharePercent: "68.17",
    },
    {
      method: "MOBILE_MONEY",
      count: 22,
      received: "8350.50",
      refunded: "0.00",
      net: "8350.50",
      sharePercent: "31.83",
    },
  ],
};

export const bestSellers: BestSellers = {
  period,
  products: [
    {
      rank: 1,
      productId: "p1",
      name: "Teff Flour 1kg",
      sku: "TEFF-1KG",
      category: "Grains",
      quantity: "120.000",
      revenue: "14400.00",
    },
    {
      rank: 2,
      productId: "p2",
      name: "Cooking Oil 1L",
      sku: "OIL-1L",
      category: "Oils",
      quantity: "80.000",
      revenue: "15200.00",
    },
  ],
};

export const recentSales: RecentSale[] = [
  {
    id: "s1",
    invoiceNumber: "INV-MAIN-2026-000042",
    status: "COMPLETED",
    paymentStatus: "PAID",
    total: "540.00",
    items: 3,
    branch: "MAIN",
    cashier: "Sara Tesfaye",
    customer: null,
    completedAt: "2026-11-20T08:45:00.000Z",
  },
];

export const salesSummary: SalesSummary = {
  period,
  sales: {
    transactions: 812,
    grossSales: "301200.00",
    discounts: "1500.00",
    taxCollected: "39286.96",
    returns: "2300.00",
    returnCount: 6,
    netRevenue: "261913.04",
    averageBasket: "370.94",
    itemsSold: "3420.500",
    cancelledCount: 2,
    cancelledValue: "800.00",
  },
  profit: { costOfGoodsSold: "200913.04", grossProfit: "61000.00", grossMarginPercent: "23.29" },
  payments: [],
};

export const productReport: TableReport<ProductRow> = {
  period,
  columns: [
    "sku",
    "name",
    "category",
    "quantity",
    "transactions",
    "revenue",
    "cost",
    "profit",
    "marginPercent",
  ],
  rows: [
    {
      productId: "p1",
      sku: "TEFF-1KG",
      name: "Teff Flour 1kg",
      category: "Grains",
      quantity: "120.000",
      transactions: 90,
      revenue: "12521.74",
      cost: "9600.00",
      profit: "2921.74",
      marginPercent: "23.33",
    },
  ],
};

export const profitLoss: ProfitLoss = {
  period,
  revenue: {
    grossSales: "301200.00",
    returns: "2300.00",
    taxCollected: "36986.96",
    netRevenue: "261913.04",
  },
  costOfGoodsSold: "200913.04",
  grossProfit: "61000.00",
  grossMarginPercent: "23.29",
  operatingExpenses: {
    total: "18000.00",
    byCategory: [
      { category: "Rent", amount: "15000.00" },
      { category: "Utilities", amount: "3000.00" },
    ],
  },
  stockAdjustments: { losses: "500.00", gains: "100.00", net: "400.00" },
  netProfit: "42600.00",
  netMarginPercent: "16.27",
};
