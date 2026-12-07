"use client";

import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { useT } from "@/hooks/use-t";
import type { SeriesRow } from "@/lib/api/reports";
import { formatBusinessDate, formatMoney, formatMoneyCompact, formatNumber } from "@/lib/format";

function bucketLabel(bucket: string, groupBy: "day" | "week" | "month") {
  if (groupBy === "month") {
    const [y, m] = bucket.split("-").map(Number);
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      year: "2-digit",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(y, m - 1, 1)));
  }
  return formatBusinessDate(bucket, "short");
}

interface Point {
  bucket: string;
  label: string;
  netRevenue: number;
  row: SeriesRow;
}

/**
 * Net revenue over time (one series, so no legend: the card title names it).
 * Hover shows the bucket's full figures; the same numbers are in the reports table.
 */
export function SalesTrendChart({
  rows,
  groupBy = "day",
  className,
}: {
  rows: SeriesRow[];
  groupBy?: "day" | "week" | "month";
  className?: string;
}) {
  const t = useT();
  const config = {
    netRevenue: { label: t("dashboard.netRevenue"), color: "var(--primary)" },
  } satisfies ChartConfig;
  const data: Point[] = rows.map((row) => ({
    bucket: row.bucket,
    label: bucketLabel(row.bucket, groupBy),
    netRevenue: Number(row.netRevenue),
    row,
  }));

  return (
    <ChartContainer config={config} className={className ?? "aspect-auto h-64 w-full"}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
        <defs>
          <linearGradient id="fill-net-revenue" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-netRevenue)" stopOpacity={0.25} />
            <stop offset="100%" stopColor="var(--color-netRevenue)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border/60" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={72}
          tickFormatter={(v: number) => formatMoneyCompact(v)}
        />
        <ChartTooltip
          cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
          content={({ active, payload }) => {
            const point = active ? (payload?.[0]?.payload as Point | undefined) : undefined;
            if (!point) return null;
            const r = point.row;
            return (
              <div className="grid min-w-44 gap-1.5 rounded-lg border bg-background px-3 py-2 text-xs shadow-xl">
                <p className="font-medium">
                  {groupBy === "week"
                    ? t("dashboard.chart.weekOf", { date: formatBusinessDate(r.bucket) })
                    : point.label}
                </p>
                <TooltipRow
                  label={t("dashboard.netRevenue")}
                  value={formatMoney(r.netRevenue)}
                  swatch
                />
                <TooltipRow
                  label={t("dashboard.transactions")}
                  value={formatNumber(r.transactions)}
                />
                {Number(r.returns) > 0 && (
                  <TooltipRow label={t("dashboard.returns")} value={formatMoney(r.returns)} />
                )}
                {r.grossProfit !== null && (
                  <TooltipRow
                    label={t("dashboard.grossProfit")}
                    value={formatMoney(r.grossProfit)}
                  />
                )}
              </div>
            );
          }}
        />
        <Area
          dataKey="netRevenue"
          type="monotone"
          stroke="var(--color-netRevenue)"
          strokeWidth={2}
          fill="url(#fill-net-revenue)"
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--background)" }}
          dot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

function TooltipRow({ label, value, swatch }: { label: string; value: string; swatch?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {swatch && (
          <span className="size-2 rounded-[2px] bg-(--color-netRevenue)" aria-hidden="true" />
        )}
        {label}
      </span>
      <span className="font-mono font-medium text-foreground tabular-nums">{value}</span>
    </div>
  );
}
