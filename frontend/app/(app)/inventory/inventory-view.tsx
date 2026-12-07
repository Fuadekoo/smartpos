"use client";

import { keepPreviousData, type UseQueryResult, useQuery } from "@tanstack/react-query";
import {
  CalendarClock,
  CalendarX2,
  ClipboardCheck,
  MapPin,
  PackageMinus,
  PackagePlus,
  PackageX,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatCard } from "@/components/data/stat-card";
import { StatusBadge } from "@/components/data/status-badge";
import { AdjustmentSheet } from "@/components/inventory/adjustment-sheet";
import { changeTone } from "@/components/inventory/quantity";
import {
  type AdjustmentMode,
  StockAdjustmentSheet,
} from "@/components/inventory/stock-adjustment-sheet";
import { ValuationCard } from "@/components/inventory/valuation-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useCatalogOptions } from "@/hooks/use-catalog-options";
import { useT, useTDynamic } from "@/hooks/use-t";
import { useUrlState } from "@/hooks/use-url-state";
import {
  inventoryApi,
  type InventoryAlerts,
  type InventoryItem,
  type InventoryQuery,
  REASON_LABELS,
  type StockAdjustment,
  type StockBatch,
  type StockStatus,
  stockStatusKey,
} from "@/lib/api/inventory";
import { businessDayBounds, businessToday, presetRange } from "@/lib/dates";
import {
  formatBusinessDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatQuantity,
  humanize,
} from "@/lib/format";
import type { MessageKey } from "@/lib/i18n";
import { formatPackagedQuantity } from "@/lib/packaging";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";

const STATUSES: { value: string; label: MessageKey }[] = [
  { value: "all", label: "inventory.filter.allStock" },
  { value: "in_stock", label: "inventory.filter.inStock" },
  { value: "low_stock", label: "inventory.lowStock" },
  { value: "out_of_stock", label: "inventory.outOfStock" },
];

const SORTS: { value: string; label: MessageKey }[] = [
  { value: "name", label: "inventory.sort.name" },
  { value: "sku", label: "inventory.sort.sku" },
  { value: "quantity", label: "inventory.sort.qtyAsc" },
  { value: "-quantity", label: "inventory.sort.qtyDesc" },
  { value: "-value", label: "inventory.sort.valueDesc" },
  { value: "-lastMovementAt", label: "inventory.sort.recent" },
];

const EXPIRY_WINDOWS = [7, 14, 30, 60, 90];

// Opening-stock documents can't be filtered by reason on the API.
const ADJUSTMENT_FILTERS = [
  "STOCK_COUNT",
  "DAMAGE",
  "EXPIRY",
  "THEFT",
  "LOSS",
  "FOUND",
  "CORRECTION",
  "OTHER",
] as const;

export function InventoryView() {
  const t = useT();
  const url = useUrlState();
  const { branchId, branch } = useActiveBranch();
  const permissions = useAuthStore((s) => s.permissions);
  const canAdjust = permissions.has("inventory:adjust");
  const canValue = permissions.has("reports:financial");
  const [mode, setMode] = useState<AdjustmentMode | null>(null);

  const tab = url.get("tab") ?? "stock";
  const days = Number(url.get("days")) || 30;

  const alerts = useQuery({
    queryKey: ["inventory", "alerts", branchId, days],
    queryFn: () => inventoryApi.alerts({ branchId, expiringWithinDays: days, limit: 100 }),
    enabled: Boolean(branchId),
  });
  const summary = alerts.data?.summary;

  return (
    <>
      <PageHeader
        title={t("inventory.title")}
        description={
          branch
            ? t("inventory.descriptionAt", { branch: branch.name })
            : t("inventory.description")
        }
        actions={
          canAdjust &&
          branchId && (
            <>
              <Button variant="outline" onClick={() => setMode("count")}>
                <ClipboardCheck /> {t("inventory.stockCount")}
              </Button>
              <Button variant="outline" onClick={() => setMode("out")}>
                <PackageMinus /> {t("inventory.stockOut")}
              </Button>
              <Button onClick={() => setMode("in")}>
                <PackagePlus /> {t("inventory.stockIn")}
              </Button>
            </>
          )
        }
      />

      {branchId && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard
            label={t("inventory.lowStock")}
            value={formatNumber(summary?.lowStock)}
            hint={t("inventory.lowStockHint")}
            icon={TriangleAlert}
            tone={summary?.lowStock ? "warning" : "default"}
            loading={alerts.isPending}
          />
          <StatCard
            label={t("inventory.outOfStock")}
            value={formatNumber(summary?.outOfStock)}
            hint={t("inventory.outOfStockHint")}
            icon={PackageX}
            tone={summary?.outOfStock ? "critical" : "default"}
            loading={alerts.isPending}
          />
          <StatCard
            label={t("inventory.expiringSoon")}
            value={formatNumber(summary?.expiringSoon)}
            hint={t("inventory.expiringSoonHint", { days })}
            icon={CalendarClock}
            tone={summary?.expiringSoon ? "warning" : "default"}
            loading={alerts.isPending}
          />
          <StatCard
            label={t("inventory.expired")}
            value={formatNumber(summary?.expired)}
            hint={t("inventory.expiredHint")}
            icon={CalendarX2}
            tone={summary?.expired ? "critical" : "default"}
            loading={alerts.isPending}
          />
        </div>
      )}

      {canValue && <ValuationCard branchId={branchId} />}

      <Tabs
        value={tab}
        onValueChange={(v) => url.set({ tab: v === "stock" ? null : v })}
        className="gap-4"
      >
        <TabsList>
          <TabsTrigger value="stock">{t("inventory.tab.stock")}</TabsTrigger>
          <TabsTrigger value="alerts">
            {t("inventory.tab.alerts")}
            {summary && summary.lowStock + summary.outOfStock + summary.expired > 0 && (
              <span className="ml-1 rounded-full bg-destructive/10 px-1.5 text-xs text-destructive tabular-nums">
                {formatNumber(summary.lowStock + summary.outOfStock + summary.expired)}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="adjustments">{t("inventory.tab.adjustments")}</TabsTrigger>
        </TabsList>
        <TabsContent value="stock" className="space-y-4">
          {branchId ? <StockLevels branchId={branchId} /> : <ChooseBranch />}
        </TabsContent>
        <TabsContent value="alerts" className="space-y-4">
          {branchId ? <Alerts alerts={alerts} days={days} /> : <ChooseBranch />}
        </TabsContent>
        <TabsContent value="adjustments" className="space-y-4">
          <Adjustments branchId={branchId} />
        </TabsContent>
      </Tabs>

      {mode && branchId && (
        <StockAdjustmentSheet
          key={mode}
          mode={mode}
          branchId={branchId}
          branchName={branch?.name}
          open
          onOpenChange={(o) => !o && setMode(null)}
        />
      )}
    </>
  );
}

function ChooseBranch() {
  const t = useT();
  return (
    <Card>
      <EmptyState
        icon={<MapPin />}
        title={t("inventory.chooseBranch")}
        description={t("inventory.chooseBranchHint")}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
function StockLevels({ branchId }: { branchId: string }) {
  const tDynamic = useTDynamic();
  const t = useT();
  const router = useRouter();
  const url = useUrlState();
  const { categories } = useCatalogOptions();

  const search = url.get("q") ?? "";
  const categoryId = url.get("category") ?? "all";
  const status = url.get("status") ?? "all";
  const sort = url.get("sort") ?? "name";
  const includeInactive = url.get("inactive") === "1";

  const query: InventoryQuery = {
    page: url.page,
    branchId,
    search: search || undefined,
    categoryId: categoryId === "all" ? undefined : categoryId,
    status: status === "all" ? undefined : (status as StockStatus),
    includeInactive,
    sortBy: sort.replace("-", "") as InventoryQuery["sortBy"],
    sortOrder: sort.startsWith("-") ? "desc" : "asc",
  };
  const stock = useQuery({
    queryKey: ["inventory", "list", query],
    queryFn: () => inventoryApi.list(query),
    placeholderData: keepPreviousData,
  });
  const rows = stock.data?.items;
  const showCost = Boolean(rows?.some((r) => r.averageCost !== null));
  const filtered = Boolean(search) || categoryId !== "all" || status !== "all";

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder={t("inventory.searchPlaceholder")}
          label={t("inventory.searchLabel")}
        />
        <Select
          value={categoryId}
          onValueChange={(v) => url.set({ category: v === "all" ? null : v })}
        >
          <SelectTrigger className="sm:w-52" aria-label={t("inventory.category")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("inventory.allCategories")}</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                <span style={{ paddingLeft: c.depth * 12 }}>{c.name}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => url.set({ status: v === "all" ? null : v })}>
          <SelectTrigger className="sm:w-40" aria-label={t("inventory.stockStatus")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {t(s.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => url.set({ sort: v === "name" ? null : v })}>
          <SelectTrigger className="sm:w-52" aria-label={t("inventory.sortBy")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {t(s.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2 sm:ml-2">
          <Switch
            id="include-inactive"
            checked={includeInactive}
            onCheckedChange={(c) => url.set({ inactive: c ? "1" : null })}
          />
          <Label htmlFor="include-inactive" className="font-normal">
            {t("inventory.includeArchived")}
          </Label>
        </div>
      </div>

      <Card className="gap-0 py-0">
        {stock.isError ? (
          <QueryError error={stock.error} onRetry={() => void stock.refetch()} />
        ) : (
          <>
            <DataTable<InventoryItem>
              inset
              caption={t("inventory.tab.stock")}
              loading={stock.isPending}
              rows={rows}
              rowKey={(r) => r.product.id}
              onRowClick={(r) => router.push(`/inventory/view/?id=${r.product.id}`)}
              empty={
                <EmptyState
                  title={t(filtered ? "inventory.noMatchingProducts" : "inventory.noProducts")}
                  description={t(
                    filtered ? "inventory.noMatchingProductsHint" : "inventory.noProductsHint",
                  )}
                />
              }
              columns={[
                {
                  key: "product",
                  header: t("inventory.col.product"),
                  cell: (r) => (
                    <div className="min-w-0">
                      <p className="font-medium">
                        {r.product.name}
                        {!r.product.isActive && (
                          <StatusBadge
                            status="INACTIVE"
                            label={t("inventory.archived")}
                            className="ml-2"
                          />
                        )}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">{r.product.sku}</p>
                    </div>
                  ),
                },
                {
                  key: "category",
                  header: t("inventory.col.category"),
                  cell: (r) => r.category.name,
                  hideBelow: "lg",
                },
                {
                  key: "bin",
                  header: t("inventory.col.bin"),
                  cell: (r) => r.binLocation ?? <span className="text-muted-foreground">—</span>,
                  hideBelow: "lg",
                },
                {
                  key: "qty",
                  header: t("inventory.col.onHand"),
                  align: "right",
                  cell: (r) => (
                    <div className="flex flex-col items-end">
                      <span className="font-medium">
                        {formatQuantity(r.quantity)}{" "}
                        <span className="text-xs font-normal text-muted-foreground">{r.unit}</span>
                      </span>
                      {r.packaging && Number(r.quantity) >= Number(r.packaging.factor) && (
                        <span className="text-xs text-muted-foreground">
                          {formatPackagedQuantity(r.quantity, r.packaging, r.unit)}
                        </span>
                      )}
                    </div>
                  ),
                },
                {
                  key: "min",
                  header: t("inventory.col.reorderAt"),
                  align: "right",
                  cell: (r) => formatQuantity(r.minStockLevel),
                  hideBelow: "md",
                },
                {
                  key: "status",
                  header: t("inventory.col.status"),
                  cell: (r) => (
                    <StatusBadge
                      status={stockStatusKey(r.status)}
                      label={tDynamic(
                        `inventory.status.${stockStatusKey(r.status)}`,
                        humanize(r.status),
                      )}
                    />
                  ),
                  hideBelow: "sm",
                },
                ...(showCost
                  ? [
                      {
                        key: "cost",
                        header: t("inventory.col.avgCost"),
                        align: "right" as const,
                        cell: (r: InventoryItem) => formatMoney(r.averageCost),
                        hideBelow: "lg" as const,
                      },
                      {
                        key: "value",
                        header: t("inventory.col.value"),
                        align: "right" as const,
                        cell: (r: InventoryItem) => formatMoney(r.stockValue),
                        hideBelow: "md" as const,
                      },
                    ]
                  : []),
                {
                  key: "moved",
                  header: t("inventory.col.lastMovement"),
                  cell: (r) => formatDateTime(r.lastMovementAt),
                  hideBelow: "lg",
                },
              ]}
            />
            <DataPagination pagination={stock.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------
function Alerts({ alerts, days }: { alerts: UseQueryResult<InventoryAlerts>; days: number }) {
  const t = useT();
  const router = useRouter();
  const url = useUrlState();
  const open = (productId: string) => router.push(`/inventory/view/?id=${productId}`);

  if (alerts.isError)
    return (
      <Card>
        <QueryError error={alerts.error} onRetry={() => void alerts.refetch()} />
      </Card>
    );
  const a = alerts.data;
  const loading = alerts.isPending;

  const stockColumns = [
    {
      key: "product",
      header: t("inventory.col.product"),
      cell: (r: InventoryItem) => (
        <div>
          <p className="font-medium">{r.product.name}</p>
          <p className="font-mono text-xs text-muted-foreground">{r.product.sku}</p>
        </div>
      ),
    },
    {
      key: "qty",
      header: t("inventory.col.onHand"),
      align: "right" as const,
      cell: (r: InventoryItem) => `${formatQuantity(r.quantity)} ${r.unit}`,
    },
    {
      key: "min",
      header: t("inventory.col.reorderAt"),
      align: "right" as const,
      cell: (r: InventoryItem) => formatQuantity(r.minStockLevel),
      hideBelow: "sm" as const,
    },
    {
      key: "reorder",
      header: t("inventory.col.reorderQty"),
      align: "right" as const,
      cell: (r: InventoryItem) => formatQuantity(r.reorderQuantity),
      hideBelow: "md" as const,
    },
  ];

  const batchColumns = (expired: boolean) => [
    {
      key: "product",
      header: t("inventory.col.product"),
      cell: (b: StockBatch) => (
        <div>
          <p className="font-medium">{b.product.name}</p>
          <p className="font-mono text-xs text-muted-foreground">
            {b.product.sku} · {t("inventory.batchNo", { number: b.batchNumber })}
          </p>
        </div>
      ),
    },
    {
      key: "qty",
      header: t("inventory.col.remaining"),
      align: "right" as const,
      cell: (b: StockBatch) => formatQuantity(b.quantityRemaining),
    },
    {
      key: "expiry",
      header: t("inventory.col.expiry"),
      cell: (b: StockBatch) => formatBusinessDate(b.expiryDate),
      hideBelow: "sm" as const,
    },
    {
      key: "days",
      header: expired ? t("inventory.expired") : t("inventory.col.expiresIn"),
      align: "right" as const,
      cell: (b: StockBatch) =>
        b.daysToExpiry === null ? (
          "—"
        ) : (
          <span className={cn("font-medium", expired ? "text-destructive" : changeTone(-1))}>
            {expired
              ? t("inventory.daysAgo", { days: formatNumber(Math.abs(b.daysToExpiry)) })
              : b.daysToExpiry === 0
                ? t("inventory.today")
                : t("inventory.daysShort", { days: formatNumber(b.daysToExpiry) })}
          </span>
        ),
    },
  ];

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <AlertCard
        title={t("inventory.outOfStock")}
        description={t("inventory.alerts.outOfStockDesc")}
        count={a?.summary.outOfStock}
        shown={a?.outOfStock.length}
      >
        <DataTable<InventoryItem>
          inset
          caption={t("inventory.outOfStock")}
          loading={loading}
          skeletonRows={3}
          rows={a?.outOfStock}
          rowKey={(r) => r.product.id}
          onRowClick={(r) => open(r.product.id)}
          empty={<EmptyState title={t("inventory.alerts.noOutOfStock")} className="py-6" />}
          columns={stockColumns}
        />
      </AlertCard>
      <AlertCard
        title={t("inventory.lowStock")}
        description={t("inventory.alerts.lowStockDesc")}
        count={a?.summary.lowStock}
        shown={a?.lowStock.length}
      >
        <DataTable<InventoryItem>
          inset
          caption={t("inventory.lowStock")}
          loading={loading}
          skeletonRows={3}
          rows={a?.lowStock}
          rowKey={(r) => r.product.id}
          onRowClick={(r) => open(r.product.id)}
          empty={<EmptyState title={t("inventory.alerts.noLowStock")} className="py-6" />}
          columns={stockColumns}
        />
      </AlertCard>
      <AlertCard
        title={t("inventory.expiringSoon")}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {t("inventory.alerts.expiringWithin")}
            <Select
              value={String(days)}
              onValueChange={(v) => url.set({ days: v === "30" ? null : v })}
            >
              <SelectTrigger
                size="sm"
                className="h-7 w-24"
                aria-label={t("inventory.alerts.expiryWindow")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPIRY_WINDOWS.map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {t("inventory.alerts.daysOption", { days: d })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
        }
        count={a?.summary.expiringSoon}
        shown={a?.expiringSoon.length}
      >
        <DataTable<StockBatch>
          inset
          caption={t("inventory.alerts.expiringBatches")}
          loading={loading}
          skeletonRows={3}
          rows={a?.expiringSoon}
          rowKey={(b) => b.id}
          onRowClick={(b) => open(b.product.id)}
          empty={<EmptyState title={t("inventory.alerts.noExpiring")} className="py-6" />}
          columns={batchColumns(false)}
        />
      </AlertCard>
      <AlertCard
        title={t("inventory.expired")}
        description={t("inventory.alerts.expiredDesc")}
        count={a?.summary.expired}
        shown={a?.expired.length}
      >
        <DataTable<StockBatch>
          inset
          caption={t("inventory.alerts.expiredBatches")}
          loading={loading}
          skeletonRows={3}
          rows={a?.expired}
          rowKey={(b) => b.id}
          onRowClick={(b) => open(b.product.id)}
          empty={<EmptyState title={t("inventory.alerts.noExpired")} className="py-6" />}
          columns={batchColumns(true)}
        />
      </AlertCard>
    </div>
  );
}

function AlertCard({
  title,
  description,
  count,
  shown,
  children,
}: {
  title: string;
  description: ReactNode;
  count: number | undefined;
  shown: number | undefined;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          {title}
          {count !== undefined && (
            <span className="text-sm font-normal text-muted-foreground tabular-nums">
              ({formatNumber(count)})
            </span>
          )}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
        {count !== undefined && shown !== undefined && count > shown && (
          <CardDescription>
            {t("inventory.alerts.showingFirst", {
              shown: formatNumber(shown),
              count: formatNumber(count),
            })}
          </CardDescription>
        )}
      </CardHeader>
      {children}
    </Card>
  );
}

// ---------------------------------------------------------------------------
function Adjustments({ branchId }: { branchId: string | null }) {
  const t = useT();
  const tDynamic = useTDynamic();
  const url = useUrlState();
  const fallback = presetRange("last30", businessToday());
  const range = { from: url.get("from") ?? fallback.from, to: url.get("to") ?? fallback.to };
  const reason = url.get("reason") ?? "all";
  const selected = url.get("adj") ?? null;

  const query = {
    page: url.page,
    branchId,
    reason: reason === "all" ? undefined : reason,
    ...businessDayBounds(range),
  };
  const adjustments = useQuery({
    queryKey: ["inventory", "adjustments", query],
    queryFn: () => inventoryApi.adjustments(query),
    placeholderData: keepPreviousData,
  });
  const showValue = Boolean(adjustments.data?.items.some((a) => a.totalValueChange !== null));

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <DateRangePicker
          value={range}
          onChange={(r) => url.set({ from: r.from, to: r.to })}
          className="sm:w-60"
        />
        <Select value={reason} onValueChange={(v) => url.set({ reason: v === "all" ? null : v })}>
          <SelectTrigger className="sm:w-48" aria-label={t("inventory.reason")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("inventory.adj.allReasons")}</SelectItem>
            {ADJUSTMENT_FILTERS.map((r) => (
              <SelectItem key={r} value={r}>
                {tDynamic(`inventory.reason.${r}`, REASON_LABELS[r] ?? humanize(r))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Card className="gap-0 py-0">
        {adjustments.isError ? (
          <QueryError error={adjustments.error} onRetry={() => void adjustments.refetch()} />
        ) : (
          <>
            <DataTable<StockAdjustment>
              inset
              caption={t("inventory.adj.caption")}
              loading={adjustments.isPending}
              rows={adjustments.data?.items}
              rowKey={(a) => a.id}
              onRowClick={(a) => url.set({ adj: a.id }, { resetPage: false })}
              empty={
                <EmptyState
                  title={t("inventory.adj.empty")}
                  description={t("inventory.adj.emptyHint")}
                />
              }
              columns={[
                {
                  key: "number",
                  header: t("inventory.col.number"),
                  cell: (a) => <span className="font-mono text-xs">{a.adjustmentNumber}</span>,
                },
                {
                  key: "date",
                  header: t("inventory.col.date"),
                  cell: (a) => formatDateTime(a.createdAt),
                  hideBelow: "sm",
                },
                {
                  key: "reason",
                  header: t("inventory.col.reason"),
                  cell: (a) => (
                    <StatusBadge
                      status={a.reason}
                      label={tDynamic(
                        `inventory.reason.${a.reason}`,
                        REASON_LABELS[a.reason] ?? humanize(a.reason),
                      )}
                    />
                  ),
                },
                {
                  key: "branch",
                  header: t("inventory.col.branch"),
                  cell: (a) => a.branch.name,
                  hideBelow: "lg",
                },
                {
                  key: "items",
                  header: t("inventory.col.lines"),
                  align: "right",
                  cell: (a) => formatNumber(a.items.length),
                  hideBelow: "md",
                },
                {
                  key: "by",
                  header: t("inventory.col.by"),
                  cell: (a) => a.createdBy.name,
                  hideBelow: "md",
                },
                ...(showValue
                  ? [
                      {
                        key: "value",
                        header: t("inventory.col.valueChange"),
                        align: "right" as const,
                        cell: (a: StockAdjustment) => (
                          <span className={changeTone(a.totalValueChange ?? 0)}>
                            {formatMoney(a.totalValueChange)}
                          </span>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
            <DataPagination pagination={adjustments.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>
      <AdjustmentSheet
        adjustmentId={selected}
        onClose={() => url.set({ adj: null }, { resetPage: false })}
      />
    </>
  );
}
