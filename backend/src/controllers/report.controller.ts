import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { dashboardService } from '../services/dashboard.service.js';
import { asCsv, reportService } from '../services/report.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { requireUser } from '../utils/requestContext.js';
import type {
  bestSellersQuerySchema,
  chartQuerySchema,
  dashboardQuerySchema,
  productReportQuerySchema,
  rangeQuerySchema,
  recentQuerySchema,
  seriesQuerySchema,
  tableReportQuerySchema,
} from '../validators/report.validator.js';

interface Tabular {
  period: { from: string; to: string };
  columns: string[];
  rows?: Array<Record<string, unknown>>;
  series?: Array<Record<string, unknown>>;
}

/** Sends JSON, or a CSV download when ?format=csv. */
function respond(format: 'json' | 'csv', res: Response, name: string, result: Tabular) {
  if (format === 'csv') {
    const rows = result.rows ?? result.series ?? [];
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${name}-${result.period.from}-to-${result.period.to}.csv"`,
    );
    res.type('text/csv; charset=utf-8').send(asCsv({ columns: result.columns, rows }));
    return;
  }
  sendSuccess(res, result);
}

type Range = ValidatedRequest<{ query: typeof rangeQuerySchema }>;
type Table = ValidatedRequest<{ query: typeof tableReportQuerySchema }>;

export const reportController = {
  async salesSummary(req: Range, res: Response) {
    sendSuccess(res, await reportService.salesSummary(req.query, requireUser(req)));
  },
  async salesSeries(req: ValidatedRequest<{ query: typeof seriesQuerySchema }>, res: Response) {
    respond(
      req.query.format,
      res,
      'sales-by-period',
      await reportService.salesSeries(req.query, requireUser(req)),
    );
  },
  async salesByProduct(
    req: ValidatedRequest<{ query: typeof productReportQuerySchema }>,
    res: Response,
  ) {
    respond(
      req.query.format,
      res,
      'sales-by-product',
      await reportService.salesByProduct(req.query, requireUser(req)),
    );
  },
  async salesByCategory(req: Table, res: Response) {
    respond(
      req.query.format,
      res,
      'sales-by-category',
      await reportService.salesByCategory(req.query, requireUser(req)),
    );
  },
  async salesByCashier(req: Table, res: Response) {
    respond(
      req.query.format,
      res,
      'sales-by-cashier',
      await reportService.salesByCashier(req.query, requireUser(req)),
    );
  },
  async salesByBranch(req: Table, res: Response) {
    respond(
      req.query.format,
      res,
      'sales-by-branch',
      await reportService.salesByBranch(req.query, requireUser(req)),
    );
  },
  async paymentMethods(req: Range, res: Response) {
    sendSuccess(res, await reportService.paymentMethods(req.query, requireUser(req)));
  },
  async expenses(req: Table, res: Response) {
    respond(
      req.query.format,
      res,
      'expenses',
      await reportService.expenses(req.query, requireUser(req)),
    );
  },
  async purchases(req: Table, res: Response) {
    respond(
      req.query.format,
      res,
      'purchases',
      await reportService.purchases(req.query, requireUser(req)),
    );
  },
  async profitLoss(req: Range, res: Response) {
    sendSuccess(res, await reportService.profitLoss(req.query, requireUser(req)));
  },
};

export const dashboardController = {
  async summary(req: ValidatedRequest<{ query: typeof dashboardQuerySchema }>, res: Response) {
    sendSuccess(res, await dashboardService.summary(req.query.branchId, requireUser(req)));
  },
  async salesChart(req: ValidatedRequest<{ query: typeof chartQuerySchema }>, res: Response) {
    sendSuccess(
      res,
      await dashboardService.salesChart(req.query.branchId, req.query.days, requireUser(req)),
    );
  },
  async bestSellers(
    req: ValidatedRequest<{ query: typeof bestSellersQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await dashboardService.bestSellers(
        req.query.branchId,
        req.query.days,
        req.query.limit,
        requireUser(req),
      ),
    );
  },
  async recentTransactions(
    req: ValidatedRequest<{ query: typeof recentQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await dashboardService.recentTransactions(
        req.query.branchId,
        req.query.limit,
        requireUser(req),
      ),
    );
  },
  async paymentMethods(req: ValidatedRequest<{ query: typeof chartQuerySchema }>, res: Response) {
    sendSuccess(
      res,
      await dashboardService.paymentMethods(req.query.branchId, req.query.days, requireUser(req)),
    );
  },
};
