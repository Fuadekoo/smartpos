"use client";

import { useQuery } from "@tanstack/react-query";
import { QueryError } from "@/components/data/query-state";
import { StatCard } from "@/components/data/stat-card";
import { Skeleton } from "@/components/ui/skeleton";
import { type RangeParams, reportsApi } from "@/lib/api/reports";
import { formatBusinessDate, formatMoney, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ReportCard } from "./report-card";

/** Income statement for the period, laid out like an accountant would read it. */
export function ProfitLossTab({ params }: { params: RangeParams }) {
  const q = useQuery({
    queryKey: ["reports", "profit-loss", params],
    queryFn: () => reportsApi.profitLoss(params),
  });

  if (q.isError) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Net revenue"
          loading={q.isPending}
          value={formatMoney(d?.revenue.netRevenue)}
        />
        <StatCard
          label="Gross profit"
          loading={q.isPending}
          value={formatMoney(d?.grossProfit)}
          hint={d && `Margin ${formatPercent(d.grossMarginPercent)}`}
        />
        <StatCard
          label="Net profit"
          loading={q.isPending}
          tone={d && Number(d.netProfit) < 0 ? "critical" : "default"}
          value={formatMoney(d?.netProfit)}
          hint={d && `Margin ${formatPercent(d.netMarginPercent)}`}
        />
      </div>

      <ReportCard
        title="Profit and loss statement"
        description={
          d
            ? `${formatBusinessDate(d.period.from)} – ${formatBusinessDate(d.period.to)} · amounts exclude VAT`
            : undefined
        }
      >
        {q.isPending || !d ? (
          <div className="space-y-3">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-5 w-full" />
            ))}
          </div>
        ) : (
          <table className="w-full max-w-2xl text-sm">
            <caption className="sr-only">Profit and loss statement</caption>
            <tbody>
              <Section title="Revenue" />
              <Line label="Gross sales (incl. VAT)" value={d.revenue.grossSales} />
              <Line label="Less returns" value={d.revenue.returns} negative />
              <Line label="Less VAT collected" value={d.revenue.taxCollected} negative />
              <Line label="Net revenue" value={d.revenue.netRevenue} total />

              <Line label="Cost of goods sold" value={d.costOfGoodsSold} negative spaced />
              <Line
                label="Gross profit"
                value={d.grossProfit}
                total
                hint={`${formatPercent(d.grossMarginPercent)} margin`}
              />

              <Section title="Operating expenses" />
              {d.operatingExpenses.byCategory.length === 0 ? (
                <Line label="No expenses recorded" value={null} muted />
              ) : (
                d.operatingExpenses.byCategory.map((e) => (
                  <Line key={e.category} label={e.category} value={e.amount} indent />
                ))
              )}
              <Line label="Total operating expenses" value={d.operatingExpenses.total} negative />

              <Section title="Stock adjustments" />
              <Line
                label="Losses (damage, expiry, shrinkage)"
                value={d.stockAdjustments.losses}
                indent
              />
              <Line label="Gains (count surpluses)" value={d.stockAdjustments.gains} indent />
              <Line
                label="Net stock adjustment"
                value={d.stockAdjustments.net}
                negative={Number(d.stockAdjustments.net) > 0}
              />

              <Line
                label="Net profit"
                value={d.netProfit}
                total
                grand
                hint={`${formatPercent(d.netMarginPercent)} margin`}
              />
            </tbody>
          </table>
        )}
      </ReportCard>
    </div>
  );
}

function Section({ title }: { title: string }) {
  return (
    <tr>
      <th
        scope="rowgroup"
        colSpan={2}
        className="pt-5 pb-1.5 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase"
      >
        {title}
      </th>
    </tr>
  );
}

function Line({
  label,
  value,
  negative,
  total,
  grand,
  indent,
  spaced,
  muted,
  hint,
}: {
  label: string;
  value: string | null;
  negative?: boolean;
  total?: boolean;
  grand?: boolean;
  indent?: boolean;
  spaced?: boolean;
  muted?: boolean;
  hint?: string;
}) {
  const amount = value === null ? "" : negative ? `(${formatMoney(value)})` : formatMoney(value);
  return (
    <tr
      className={cn(total && "border-t", grand && "border-t-2 border-double border-foreground/40")}
    >
      <th
        scope="row"
        className={cn(
          "py-1.5 text-left font-normal",
          indent && "pl-4",
          spaced && "pt-5",
          total && "font-semibold",
          grand && "py-3 text-base",
          muted && "text-muted-foreground",
        )}
      >
        {label}
        {hint && <span className="ml-2 text-xs font-normal text-muted-foreground">{hint}</span>}
      </th>
      <td
        className={cn(
          "py-1.5 text-right tabular-nums",
          spaced && "pt-5",
          total && "font-semibold",
          grand && "py-3 text-base",
          grand && value !== null && Number(value) < 0 && "text-destructive",
        )}
      >
        {amount}
      </td>
    </tr>
  );
}
