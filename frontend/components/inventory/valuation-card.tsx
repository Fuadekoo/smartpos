"use client";

import { useQuery } from "@tanstack/react-query";
import { BarList } from "@/components/data/bar-list";
import { QueryError } from "@/components/data/query-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/use-t";
import { inventoryApi } from "@/lib/api/inventory";
import { formatMoney, formatNumber } from "@/lib/format";

/** Stock value at weighted-average cost and at retail, with the top categories. */
export function ValuationCard({ branchId }: { branchId: string | null }) {
  const t = useT();
  const valuation = useQuery({
    queryKey: ["inventory", "valuation", branchId],
    queryFn: () => inventoryApi.valuation(branchId),
  });
  const v = valuation.data;
  const top = [...(v?.byCategory ?? [])]
    .sort((a, b) => Number(b.costValue) - Number(a.costValue))
    .slice(0, 6);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("inventory.valuation.title")}</CardTitle>
        <CardDescription>
          {t(branchId ? "inventory.valuation.descBranch" : "inventory.valuation.descAll")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {valuation.isError ? (
          <QueryError error={valuation.error} onRetry={() => void valuation.refetch()} />
        ) : !v ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3 md:grid-cols-1">
              <Figure
                label={t("inventory.valuation.costValue")}
                value={formatMoney(v.totals.costValue)}
                strong
              />
              <Figure
                label={t("inventory.valuation.retailValue")}
                value={formatMoney(v.totals.retailValue)}
              />
              <Figure
                label={t("inventory.valuation.potentialMargin")}
                value={formatMoney(v.totals.potentialGrossMargin)}
              />
            </dl>
            {top.length > 0 ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("inventory.valuation.topCategories")}</p>
                <BarList
                  items={top.map((c) => ({
                    key: c.category.id,
                    label: c.category.name,
                    value: Number(c.costValue),
                    display: formatMoney(c.costValue),
                    detail: t("inventory.valuation.productsCount", {
                      count: formatNumber(c.products),
                    }),
                  }))}
                />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("inventory.valuation.noStock")}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 sm:block md:flex">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "text-xl font-semibold tabular-nums" : "font-medium tabular-nums"}>
        {value}
      </dd>
    </div>
  );
}
