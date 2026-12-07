import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import { dashboardController, reportController } from '../controllers/report.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import {
  bestSellersQuerySchema,
  chartQuerySchema,
  dashboardQuerySchema,
  productReportQuerySchema,
  profitLossResponseSchema,
  rangeQuerySchema,
  recentQuerySchema,
  salesSummaryResponseSchema,
  seriesQuerySchema,
  tableReportQuerySchema,
} from '../validators/report.validator.js';

const P = PERMISSIONS;

// --- /reports ------------------------------------------------------------------------
export const reportRouter = Router();
reportRouter.use(authenticate(), requirePermission(P.REPORTS_VIEW));
reportRouter.get(
  '/sales-summary',
  ...validated({ query: rangeQuerySchema }, reportController.salesSummary),
);
reportRouter.get(
  '/sales-by-period',
  ...validated({ query: seriesQuerySchema }, reportController.salesSeries),
);
reportRouter.get(
  '/sales-by-product',
  ...validated({ query: productReportQuerySchema }, reportController.salesByProduct),
);
reportRouter.get(
  '/sales-by-category',
  ...validated({ query: tableReportQuerySchema }, reportController.salesByCategory),
);
reportRouter.get(
  '/sales-by-cashier',
  ...validated({ query: tableReportQuerySchema }, reportController.salesByCashier),
);
reportRouter.get(
  '/sales-by-branch',
  ...validated({ query: tableReportQuerySchema }, reportController.salesByBranch),
);
reportRouter.get(
  '/payment-methods',
  ...validated({ query: rangeQuerySchema }, reportController.paymentMethods),
);
reportRouter.get(
  '/expenses',
  ...validated({ query: tableReportQuerySchema }, reportController.expenses),
);
reportRouter.get(
  '/purchases',
  ...validated({ query: tableReportQuerySchema }, reportController.purchases),
);
reportRouter.get(
  '/profit-loss',
  requirePermission(P.REPORTS_FINANCIAL),
  ...validated({ query: rangeQuerySchema }, reportController.profitLoss),
);

// --- /dashboard ----------------------------------------------------------------------
export const dashboardRouter = Router();
dashboardRouter.use(authenticate(), requirePermission(P.DASHBOARD_VIEW));
dashboardRouter.get(
  '/summary',
  ...validated({ query: dashboardQuerySchema }, dashboardController.summary),
);
dashboardRouter.get(
  '/sales-chart',
  ...validated({ query: chartQuerySchema }, dashboardController.salesChart),
);
dashboardRouter.get(
  '/best-sellers',
  ...validated({ query: bestSellersQuerySchema }, dashboardController.bestSellers),
);
dashboardRouter.get(
  '/recent-transactions',
  ...validated({ query: recentQuerySchema }, dashboardController.recentTransactions),
);
dashboardRouter.get(
  '/payment-methods',
  ...validated({ query: chartQuerySchema }, dashboardController.paymentMethods),
);

// --- OpenAPI -------------------------------------------------------------------------
const defs =
  'Dates are business days in the configured time zone. Net revenue excludes VAT and is net of returns. ' +
  'Cost, profit and margin fields are null (or omitted) without reports:financial. Cancelled sales are excluded.';
const rep = ['Reports'];
documentRoute({
  method: 'get',
  path: '/reports/sales-summary',
  tags: rep,
  summary: 'Sales summary: revenue, tax, returns, gross profit, payments',
  description: defs,
  permissions: [P.REPORTS_VIEW],
  request: { query: rangeQuerySchema },
  response: salesSummaryResponseSchema,
});
documentRoute({
  method: 'get',
  path: '/reports/sales-by-period',
  tags: rep,
  summary: 'Daily / weekly / monthly sales series (format=csv supported)',
  description: defs,
  permissions: [P.REPORTS_VIEW],
  request: { query: seriesQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/reports/sales-by-product',
  tags: rep,
  summary: 'Product performance (net of returns)',
  description: defs,
  permissions: [P.REPORTS_VIEW],
  request: { query: productReportQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/reports/sales-by-category',
  tags: rep,
  summary: 'Category performance with revenue share',
  description: defs,
  permissions: [P.REPORTS_VIEW],
  request: { query: tableReportQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/reports/sales-by-cashier',
  tags: rep,
  summary: 'Cashier performance: sales, returns, cancellations',
  description: defs,
  permissions: [P.REPORTS_VIEW],
  request: { query: tableReportQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/reports/sales-by-branch',
  tags: rep,
  summary: 'Branch comparison',
  description: defs,
  permissions: [P.REPORTS_VIEW],
  request: { query: tableReportQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/reports/payment-methods',
  tags: rep,
  summary: 'Payments received and refunded by method',
  permissions: [P.REPORTS_VIEW],
  request: { query: rangeQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/reports/expenses',
  tags: rep,
  summary: 'Expenses by category (by expense date)',
  permissions: [P.REPORTS_VIEW],
  request: { query: tableReportQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/reports/purchases',
  tags: rep,
  summary: 'Goods received by supplier, returns and outstanding payables',
  permissions: [P.REPORTS_VIEW],
  request: { query: tableReportQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/reports/profit-loss',
  tags: rep,
  summary: 'Profit & loss statement',
  description: `${defs} Net profit = gross profit − operating expenses (excl. recoverable tax) − net stock losses.`,
  permissions: [P.REPORTS_FINANCIAL],
  request: { query: rangeQuerySchema },
  response: profitLossResponseSchema,
});

const dash = ['Dashboard'];
documentRoute({
  method: 'get',
  path: '/dashboard/summary',
  tags: dash,
  summary: 'Today and month-to-date KPIs, stock alerts and balances',
  description: defs,
  permissions: [P.DASHBOARD_VIEW],
  request: { query: dashboardQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/dashboard/sales-chart',
  tags: dash,
  summary: 'Daily sales for the last N days',
  permissions: [P.DASHBOARD_VIEW],
  request: { query: chartQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/dashboard/best-sellers',
  tags: dash,
  summary: 'Top products by quantity',
  permissions: [P.DASHBOARD_VIEW],
  request: { query: bestSellersQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/dashboard/recent-transactions',
  tags: dash,
  summary: 'Latest sales',
  permissions: [P.DASHBOARD_VIEW],
  request: { query: recentQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/dashboard/payment-methods',
  tags: dash,
  summary: 'Payment method mix for the last N days',
  permissions: [P.DASHBOARD_VIEW],
  request: { query: chartQuerySchema },
});
