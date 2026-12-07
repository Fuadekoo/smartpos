import { z } from 'zod';
import '../docs/registry.js';
import { uuidSchema } from './common.validator.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const MAX_SPAN_DAYS = 1100;

const span = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

const rangeFields = {
  from: isoDate
    .optional()
    .openapi({ description: 'Business date (default: first day of this month)' }),
  to: isoDate.optional().openapi({ description: 'Business date, inclusive (default: today)' }),
  branchId: uuidSchema.optional().openapi({ description: 'Omit for all branches you can access' }),
};

function rangeRules(
  v: { from?: string | undefined; to?: string | undefined },
  ctx: z.RefinementCtx,
) {
  if (v.from && v.to) {
    if (v.from > v.to)
      ctx.addIssue({ code: 'custom', path: ['from'], message: 'from must be on or before to' });
    else if (span(v.from, v.to) > MAX_SPAN_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Range cannot exceed ${MAX_SPAN_DAYS} days`,
      });
    }
  }
}

const format = z.enum(['json', 'csv']).default('json');

export const rangeQuerySchema = z.object(rangeFields).superRefine(rangeRules);

export const seriesQuerySchema = z
  .object({ ...rangeFields, groupBy: z.enum(['day', 'week', 'month']).default('day'), format })
  .superRefine(rangeRules);

export const productReportQuerySchema = z
  .object({
    ...rangeFields,
    categoryId: uuidSchema.optional().openapi({ description: 'Includes subcategories' }),
    sortBy: z.enum(['revenue', 'quantity', 'profit']).default('revenue'),
    limit: z.coerce.number().int().min(1).max(1000).default(50),
    format,
  })
  .superRefine(rangeRules);

export const tableReportQuerySchema = z.object({ ...rangeFields, format }).superRefine(rangeRules);

export const dashboardQuerySchema = z.object({ branchId: uuidSchema.optional() });

export const chartQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  days: z.coerce.number().int().min(7).max(366).default(30),
});

export const bestSellersQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  days: z.coerce.number().int().min(1).max(366).default(30),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const recentQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const money = z.string().openapi({ example: '1250.00' });
const moneyOrNull = money.nullable().openapi({ description: 'null without reports:financial' });

export const salesSummaryResponseSchema = z
  .object({
    period: z.object({ from: z.string(), to: z.string(), timezone: z.string() }),
    sales: z.object({
      transactions: z.number().int(),
      grossSales: money.openapi({ description: 'Completed sales incl. VAT, after discounts' }),
      discounts: money,
      taxCollected: money.openapi({ description: 'VAT on sales minus VAT refunded' }),
      returns: money.openapi({ description: 'Refunds incl. VAT' }),
      returnCount: z.number().int(),
      netRevenue: money.openapi({ description: 'Sales minus returns, excluding VAT' }),
      averageBasket: money,
      itemsSold: z.string(),
      cancelledCount: z.number().int(),
      cancelledValue: money,
    }),
    profit: z.object({
      costOfGoodsSold: moneyOrNull,
      grossProfit: moneyOrNull,
      grossMarginPercent: z.string().nullable(),
    }),
    payments: z.array(
      z.object({
        method: z.string(),
        count: z.number().int(),
        received: money,
        refunded: money,
        net: money,
      }),
    ),
  })
  .openapi('SalesSummary');

export const profitLossResponseSchema = z
  .object({
    period: z.object({ from: z.string(), to: z.string(), timezone: z.string() }),
    revenue: z.object({
      grossSales: money,
      returns: money,
      taxCollected: money,
      netRevenue: money,
    }),
    costOfGoodsSold: money,
    grossProfit: money,
    grossMarginPercent: z.string(),
    operatingExpenses: z.object({
      total: money,
      byCategory: z.array(z.object({ category: z.string(), amount: money })),
    }),
    stockAdjustments: z.object({ losses: money, gains: money, net: money }),
    netProfit: money,
    netMarginPercent: z.string(),
  })
  .openapi('ProfitAndLoss');

export type RangeQuery = z.infer<typeof rangeQuerySchema>;
export type SeriesQuery = z.infer<typeof seriesQuerySchema>;
export type ProductReportQuery = z.infer<typeof productReportQuerySchema>;
export type TableReportQuery = z.infer<typeof tableReportQuerySchema>;
