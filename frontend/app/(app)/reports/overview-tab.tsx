"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SalesTrendChart } from "@/components/charts/sales-trend-chart";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatCard } from "@/components/data/stat-card";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type RangeParams, reportsApi, type SeriesRow } from "@/lib/api/reports";
import { defaultGroupBy } from "@/lib/dates";
import {
  formatBusinessDate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatQuantity,
} from "@/lib/format";
import { ReportCard } from "./report-card";

type GroupBy = "day" | "week" | "month";

export function OverviewTab({ params }: { params: RangeParams }) {
  const [groupByChoice, setGroupBy] = useState<GroupBy | null>(null);
  const groupBy = groupByChoice ?? defaultGroupBy(params);

  const summary = useQuery({
    queryKey: ["reports", "summary", params],
    queryFn: () => reportsApi.summary(params),
  });
  const series = useQuery({
    queryKey: ["reports", "series", params, groupBy],
    queryFn: () => reportsApi.series(params, groupBy),
    placeholderData: (prev) => prev,
  });

  if (summary.isError) {
    return <QueryError error={summary.error} onRetry={() => void summary.refetch()} />;
  }
  const s = summary.data?.sales;
  const p = summary.data?.profit;
  const loading = summary.isPending;
  const financial = p?.grossProfit !== null && p?.grossProfit !== undefined;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Net revenue"
          loading={loading}
          value={formatMoney(s?.netRevenue)}
          hint="Excluding VAT, net of returns"
        />
        <StatCard
          label="Gross sales"
          loading={loading}
          value={formatMoney(s?.grossSales)}
          hint={s && `Incl. VAT · discounts ${formatMoney(s.discounts)}`}
        />
        <StatCard
          label="Transactions"
          loading={loading}
          value={formatNumber(s?.transactions)}
          hint={s && `Average basket ${formatMoney(s.averageBasket)}`}
        />
        {financial ? (
          <StatCard
            label="Gross profit"
            loading={loading}
            value={formatMoney(p?.grossProfit)}
            hint={p && `Margin ${formatPercent(p.grossMarginPercent)}`}
          />
        ) : (
          <StatCard
            label="Items sold"
            loading={loading}
            value={formatQuantity(s?.itemsSold)}
            hint="Net of returned items"
          />
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="VAT collected" loading={loading} value={formatMoney(s?.taxCollected)} />
        <StatCard
          label="Returns"
          loading={loading}
          value={formatMoney(s?.returns)}
          hint={s && `${formatNumber(s.returnCount)} returns`}
        />
        <StatCard
          label="Cancelled sales"
          loading={loading}
          value={formatNumber(s?.cancelledCount)}
          hint={s && `Worth ${formatMoney(s.cancelledValue)}`}
        />
        {financial ? (
          <StatCard
            label="Cost of goods sold"
            loading={loading}
            value={formatMoney(p?.costOfGoodsSold)}
          />
        ) : (
          <StatCard label="Discounts given" loading={loading} value={formatMoney(s?.discounts)} />
        )}
      </div>

      <ReportCard
        title="Net revenue over time"
        description={`Grouped by ${groupBy}`}
        onExport={() => reportsApi.exportCsv("/reports/sales-by-period", params, { groupBy })}
        action={
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={groupBy}
            onValueChange={(v) => v && setGroupBy(v as GroupBy)}
            aria-label="Group by"
          >
            <ToggleGroupItem value="day" className="px-2.5">
              Day
            </ToggleGroupItem>
            <ToggleGroupItem value="week" className="px-2.5">
              Week
            </ToggleGroupItem>
            <ToggleGroupItem value="month" className="px-2.5">
              Month
            </ToggleGroupItem>
          </ToggleGroup>
        }
      >
        {series.isError ? (
          <QueryError error={series.error} onRetry={() => void series.refetch()} />
        ) : series.isPending ? (
          <Skeleton className="h-72 w-full" />
        ) : (
          <SalesTrendChart
            rows={series.data.series}
            groupBy={series.data.groupBy}
            className="aspect-auto h-72 w-full"
          />
        )}
      </ReportCard>

      <ReportCard title="Breakdown" description="The figures behind the chart" flush>
        <DataTable<SeriesRow>
          inset
          caption="Sales by period"
          loading={series.isPending}
          rows={series.data?.series.filter((r) => r.transactions > 0 || Number(r.returns) > 0)}
          rowKey={(r) => r.bucket}
          empty={<EmptyState title="No sales in this period" />}
          columns={[
            {
              key: "bucket",
              header: groupBy === "week" ? "Week of" : groupBy === "month" ? "Month" : "Date",
              cell: (r) =>
                groupBy === "month" ? r.bucket.slice(0, 7) : formatBusinessDate(r.bucket),
            },
            {
              key: "tx",
              header: "Transactions",
              align: "right",
              cell: (r) => formatNumber(r.transactions),
            },
            {
              key: "gross",
              header: "Gross sales",
              align: "right",
              cell: (r) => formatMoney(r.grossSales),
              hideBelow: "md",
            },
            {
              key: "returns",
              header: "Returns",
              align: "right",
              cell: (r) => formatMoney(r.returns),
              hideBelow: "lg",
            },
            {
              key: "tax",
              header: "VAT",
              align: "right",
              cell: (r) => formatMoney(r.taxCollected),
              hideBelow: "lg",
            },
            {
              key: "net",
              header: "Net revenue",
              align: "right",
              cell: (r) => <span className="font-medium">{formatMoney(r.netRevenue)}</span>,
            },
            ...(financial
              ? [
                  {
                    key: "profit",
                    header: "Gross profit",
                    align: "right" as const,
                    cell: (r: SeriesRow) => formatMoney(r.grossProfit),
                    hideBelow: "sm" as const,
                  },
                ]
              : []),
          ]}
        />
      </ReportCard>
    </div>
  );
}
