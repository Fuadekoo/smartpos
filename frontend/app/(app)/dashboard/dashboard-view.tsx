"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Boxes,
  PackageX,
  Receipt,
  ShoppingBasket,
  ShoppingCart,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SalesTrendChart } from "@/components/charts/sales-trend-chart";
import { BarList } from "@/components/data/bar-list";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatCard } from "@/components/data/stat-card";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useT, useTDynamic } from "@/hooks/use-t";
import { dashboardApi, type RecentSale } from "@/lib/api/reports";
import {
  formatBusinessDate,
  formatMoney,
  formatNumber,
  formatQuantity,
  formatTime,
  paymentMethodLabel,
} from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";

const REFRESH_MS = 60_000;
const RANGES = [
  { days: 7, label: "dashboard.range.7" },
  { days: 30, label: "dashboard.range.30" },
  { days: 90, label: "dashboard.range.90" },
] as const;

function greetingKey(hour: number) {
  if (hour < 12) return "dashboard.greeting.morning" as const;
  if (hour < 18) return "dashboard.greeting.afternoon" as const;
  return "dashboard.greeting.evening" as const;
}

export function DashboardView() {
  const t = useT();
  const tDynamic = useTDynamic();
  const firstName = useAuthStore((s) => s.user?.firstName);
  const permissions = useAuthStore((s) => s.permissions);
  const { branchId, branch, allowAll } = useActiveBranch();
  const [days, setDays] = useState<number>(30);
  const scopeLabel =
    branch?.name ??
    (branchId === null && allowAll ? t("dashboard.scope.all") : t("dashboard.scope.yours"));

  const summary = useQuery({
    queryKey: ["dashboard", "summary", branchId],
    queryFn: () => dashboardApi.summary(branchId),
    refetchInterval: REFRESH_MS,
  });
  const chart = useQuery({
    queryKey: ["dashboard", "sales-chart", branchId, days],
    queryFn: () => dashboardApi.salesChart(branchId, days),
    placeholderData: (prev) => prev,
  });
  const payments = useQuery({
    queryKey: ["dashboard", "payment-methods", branchId, days],
    queryFn: () => dashboardApi.paymentMethods(branchId, days),
    placeholderData: (prev) => prev,
  });
  const bestSellers = useQuery({
    queryKey: ["dashboard", "best-sellers", branchId, days],
    queryFn: () => dashboardApi.bestSellers(branchId, days),
    placeholderData: (prev) => prev,
  });
  const recent = useQuery({
    queryKey: ["dashboard", "recent", branchId],
    queryFn: () => dashboardApi.recent(branchId),
    refetchInterval: REFRESH_MS,
  });

  const s = summary.data;
  const financial = s?.today.grossProfit !== null && s?.today.grossProfit !== undefined;

  return (
    <>
      <PageHeader
        title={t(greetingKey(new Date().getHours()), {
          name: firstName ?? t("dashboard.greeting.fallbackName"),
        })}
        description={
          s
            ? `${scopeLabel} · ${formatBusinessDate(s.businessDate)}`
            : `${scopeLabel} · ${t("dashboard.todaysOverview")}`
        }
        actions={
          <>
            {permissions.has("reports:view") && (
              <Button asChild variant="outline">
                <Link href="/reports">
                  <TrendingUp /> {t("dashboard.reports")}
                </Link>
              </Button>
            )}
            {permissions.has("pos:sell") && (
              <Button asChild>
                <Link href="/pos">
                  <ShoppingCart /> {t("dashboard.openPos")}
                </Link>
              </Button>
            )}
          </>
        }
      />

      {summary.isError ? (
        <Card>
          <QueryError error={summary.error} onRetry={() => void summary.refetch()} />
        </Card>
      ) : (
        <section
          aria-label={t("dashboard.today")}
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          <StatCard
            label={t("dashboard.netRevenueToday")}
            icon={Banknote}
            loading={summary.isPending}
            value={formatMoney(s?.today.netRevenue)}
            hint={
              s && t("dashboard.netRevenueTodayHint", { amount: formatMoney(s.today.grossSales) })
            }
          />
          <StatCard
            label={t("dashboard.transactionsToday")}
            icon={Receipt}
            loading={summary.isPending}
            value={formatNumber(s?.today.transactions)}
            hint={
              s &&
              t("dashboard.transactionsTodayHint", { amount: formatMoney(s.today.averageBasket) })
            }
          />
          {financial ? (
            <StatCard
              label={t("dashboard.grossProfitToday")}
              icon={TrendingUp}
              loading={summary.isPending}
              value={formatMoney(s?.today.grossProfit)}
              hint={t("dashboard.grossProfitTodayHint")}
            />
          ) : (
            <StatCard
              label={t("dashboard.returnsToday")}
              icon={Receipt}
              loading={summary.isPending}
              value={formatMoney(s?.today.returns)}
              hint={t("dashboard.returnsTodayHint")}
            />
          )}
          <StatCard
            label={t("dashboard.stockAlerts")}
            icon={AlertTriangle}
            tone={
              s && s.inventory.outOfStock > 0
                ? "critical"
                : s && s.inventory.lowStock > 0
                  ? "warning"
                  : "default"
            }
            loading={summary.isPending}
            value={formatNumber(s ? s.inventory.lowStock + s.inventory.outOfStock : undefined)}
            hint={
              s &&
              t("dashboard.stockAlertsHint", {
                out: formatNumber(s.inventory.outOfStock),
                low: formatNumber(s.inventory.lowStock),
              })
            }
          />
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t("dashboard.netRevenue")}</CardTitle>
            <CardDescription>{t("dashboard.netRevenueDescription")}</CardDescription>
            <CardAction>
              <ToggleGroup
                type="single"
                size="sm"
                variant="outline"
                value={String(days)}
                onValueChange={(v) => v && setDays(Number(v))}
                aria-label={t("dashboard.chartPeriod")}
              >
                {RANGES.map((r) => (
                  <ToggleGroupItem key={r.days} value={String(r.days)} className="px-2.5">
                    {t(r.label)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </CardAction>
          </CardHeader>
          <CardContent>
            {chart.isError ? (
              <QueryError error={chart.error} onRetry={() => void chart.refetch()} />
            ) : chart.isPending ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <SalesTrendChart rows={chart.data.series} groupBy="day" />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.paymentMethods")}</CardTitle>
            <CardDescription>{t("dashboard.paymentMethodsDescription", { days })}</CardDescription>
          </CardHeader>
          <CardContent>
            {payments.isError ? (
              <QueryError error={payments.error} onRetry={() => void payments.refetch()} />
            ) : payments.isPending ? (
              <ListSkeleton />
            ) : payments.data.methods.length === 0 ? (
              <EmptyState
                title={t("dashboard.noPayments")}
                description={t("dashboard.noPaymentsHint")}
              />
            ) : (
              <BarList
                items={payments.data.methods.map((m) => ({
                  key: m.method,
                  label: tDynamic(`dashboard.payment.${m.method}`, paymentMethodLabel(m.method)),
                  detail: t("dashboard.paymentCount", { count: formatNumber(m.count) }),
                  value: Number(m.net),
                  display: `${formatMoney(m.net)} · ${Number(m.sharePercent).toFixed(0)}%`,
                }))}
              />
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.thisMonth")}</CardTitle>
            <CardDescription>{t("dashboard.monthToDate")}</CardDescription>
          </CardHeader>
          <CardContent>
            {summary.isPending ? (
              <ListSkeleton />
            ) : s ? (
              <dl className="divide-y text-sm">
                <Figure
                  label={t("dashboard.netRevenue")}
                  value={formatMoney(s.monthToDate.netRevenue)}
                  strong
                />
                <Figure
                  label={t("dashboard.transactions")}
                  value={formatNumber(s.monthToDate.transactions)}
                />
                <Figure label={t("dashboard.returns")} value={formatMoney(s.monthToDate.returns)} />
                {financial && (
                  <Figure
                    label={t("dashboard.grossProfit")}
                    value={formatMoney(s.monthToDate.grossProfit)}
                  />
                )}
                <Figure
                  label={t("dashboard.operatingExpenses")}
                  value={formatMoney(s.monthToDate.expenses)}
                />
                {financial && (
                  <Figure
                    label={t("dashboard.netProfit")}
                    value={formatMoney(s.monthToDate.netProfit)}
                    strong
                  />
                )}
                <Figure
                  label={t("dashboard.purchasesReceived")}
                  value={formatMoney(s.monthToDate.purchases)}
                />
              </dl>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.inventory")}</CardTitle>
            <CardDescription>{t("dashboard.inventoryDescription")}</CardDescription>
            {permissions.has("inventory:view") && (
              <CardAction>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/inventory">
                    {t("dashboard.view")} <ArrowRight />
                  </Link>
                </Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent>
            {summary.isPending ? (
              <ListSkeleton />
            ) : s ? (
              <dl className="divide-y text-sm">
                <Figure
                  label={t("dashboard.activeProducts")}
                  icon={<ShoppingBasket className="size-4 text-muted-foreground" />}
                  value={formatNumber(s.inventory.totalProducts)}
                />
                <Figure
                  label={t("dashboard.lowStock")}
                  icon={<Boxes className="size-4 text-amber-600 dark:text-amber-400" />}
                  value={formatNumber(s.inventory.lowStock)}
                />
                <Figure
                  label={t("dashboard.outOfStock")}
                  icon={<PackageX className="size-4 text-destructive" />}
                  value={formatNumber(s.inventory.outOfStock)}
                />
                {s.inventory.stockValue !== null && (
                  <Figure
                    label={t("dashboard.stockValue")}
                    value={formatMoney(s.inventory.stockValue)}
                    strong
                  />
                )}
              </dl>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.bestSellers")}</CardTitle>
            <CardDescription>{t("dashboard.bestSellersDescription", { days })}</CardDescription>
          </CardHeader>
          <CardContent>
            {bestSellers.isError ? (
              <QueryError error={bestSellers.error} onRetry={() => void bestSellers.refetch()} />
            ) : bestSellers.isPending ? (
              <ListSkeleton />
            ) : bestSellers.data.products.length === 0 ? (
              <EmptyState
                title={t("dashboard.noSales")}
                description={t("dashboard.noSalesBestHint")}
              />
            ) : (
              <BarList
                items={bestSellers.data.products.map((p) => ({
                  key: p.productId,
                  label: p.name,
                  value: Number(p.quantity),
                  display: t("dashboard.sold", { qty: formatQuantity(p.quantity) }),
                }))}
              />
            )}
          </CardContent>
        </Card>
      </div>

      {s?.balances && (
        <section aria-label={t("dashboard.balances")} className="grid gap-4 sm:grid-cols-2">
          <StatCard
            label={t("dashboard.customersOwe")}
            value={formatMoney(s.balances.receivables)}
            hint={t("dashboard.customersOweHint", {
              count: formatNumber(s.balances.customersOwing),
            })}
          />
          <StatCard
            label={t("dashboard.youOwe")}
            value={formatMoney(s.balances.payables)}
            hint={t("dashboard.youOweHint", { count: formatNumber(s.balances.suppliersOwed) })}
          />
        </section>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("dashboard.recentSales")}</CardTitle>
          <CardDescription>{t("dashboard.recentSalesDescription")}</CardDescription>
          {(permissions.has("sales:view") || permissions.has("sales:view_all")) && (
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <Link href="/sales">
                  {t("dashboard.allSales")} <ArrowRight />
                </Link>
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="px-0">
          {recent.isError ? (
            <QueryError error={recent.error} onRetry={() => void recent.refetch()} />
          ) : (
            <DataTable<RecentSale>
              caption={t("dashboard.recentSales")}
              inset
              loading={recent.isPending}
              rows={recent.data}
              rowKey={(r) => r.id}
              empty={
                <EmptyState
                  title={t("dashboard.noSales")}
                  description={t("dashboard.noSalesRecentHint")}
                />
              }
              columns={[
                {
                  key: "invoice",
                  header: t("dashboard.col.receipt"),
                  cell: (r) => <span className="font-mono text-xs">{r.invoiceNumber}</span>,
                },
                {
                  key: "time",
                  header: t("dashboard.col.time"),
                  cell: (r) => formatTime(r.completedAt),
                  hideBelow: "sm",
                },
                {
                  key: "cashier",
                  header: t("dashboard.col.cashier"),
                  cell: (r) => r.cashier,
                  hideBelow: "md",
                },
                {
                  key: "customer",
                  header: t("dashboard.col.customer"),
                  cell: (r) => r.customer ?? t("dashboard.walkIn"),
                  hideBelow: "lg",
                },
                {
                  key: "items",
                  header: t("dashboard.col.items"),
                  align: "right",
                  cell: (r) => formatNumber(r.items),
                  hideBelow: "md",
                },
                {
                  key: "status",
                  header: t("dashboard.col.status"),
                  cell: (r) => <StatusBadge status={r.status} />,
                },
                {
                  key: "total",
                  header: t("dashboard.col.total"),
                  align: "right",
                  cell: (r) => <span className="font-medium">{formatMoney(r.total)}</span>,
                },
              ]}
            />
          )}
        </CardContent>
      </Card>
    </>
  );
}

function Figure({
  label,
  value,
  strong,
  icon,
}: {
  label: string;
  value: string;
  strong?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <dt className="flex items-center gap-2 text-muted-foreground">
        {icon}
        {label}
      </dt>
      <dd className={strong ? "font-semibold tabular-nums" : "tabular-nums"}>{value}</dd>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-4">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-2 w-full" />
        </div>
      ))}
    </div>
  );
}
