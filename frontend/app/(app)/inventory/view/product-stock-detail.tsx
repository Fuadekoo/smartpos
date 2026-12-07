"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ClipboardCheck,
  History,
  PackageMinus,
  PackagePlus,
  Pencil,
  SquarePen,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatCard } from "@/components/data/stat-card";
import { StatusBadge } from "@/components/data/status-badge";
import {
  type AdjustmentMode,
  StockAdjustmentSheet,
} from "@/components/inventory/stock-adjustment-sheet";
import { StockSettingsDialog } from "@/components/inventory/stock-settings-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useT, useTDynamic } from "@/hooks/use-t";
import { productsApi } from "@/lib/api/catalog";
import {
  inventoryApi,
  type ProductStock,
  type StockBatch,
  stockStatusKey,
} from "@/lib/api/inventory";
import {
  formatBusinessDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatQuantity,
  humanize,
} from "@/lib/format";
import { formatPackagedQuantity } from "@/lib/packaging";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";

type BranchStock = ProductStock["branches"][number];

export function ProductStockDetail() {
  const t = useT();
  const tDynamic = useTDynamic();
  const statusLabel = (status: ProductStock["branches"][number]["status"]) =>
    tDynamic(`inventory.status.${stockStatusKey(status)}`, humanize(status));
  const id = useSearchParams().get("id") ?? "";
  const { branchId: activeBranchId, branch: activeBranch } = useActiveBranch();
  const permissions = useAuthStore((s) => s.permissions);
  const canAdjust = permissions.has("inventory:adjust");
  const canSeeMovements = permissions.has("stock_movements:view");
  const canEditProduct = permissions.has("products:update");
  const [editing, setEditing] = useState<BranchStock | null>(null);
  const [mode, setMode] = useState<AdjustmentMode | null>(null);

  const stock = useQuery({
    queryKey: ["inventory", "product", id, "all"],
    queryFn: () => inventoryApi.productStock(id),
    enabled: Boolean(id),
  });
  // Full product (unit rules, cost, tracking flags) to pre-fill adjustment forms.
  const product = useQuery({
    queryKey: ["product", id],
    queryFn: () => productsApi.get(id),
    enabled: Boolean(id) && canAdjust && permissions.has("products:view"),
  });

  if (!id) return <EmptyState title={t("inventory.detail.noProduct")} action={<BackLink />} />;
  if (stock.isError) return <QueryError error={stock.error} onRetry={() => void stock.refetch()} />;
  if (stock.isPending) return <DetailSkeleton />;

  const s = stock.data;
  const p = s.product;
  // Largest packaging, to show stock as "10 × Crate + 4".
  const mainPack =
    [...(p.packagings ?? [])].sort((a, b) => Number(b.factor) - Number(a.factor))[0] ?? null;
  const showCost = s.branches.some((b) => b.stockValue !== null);
  const totalValue = showCost
    ? s.branches.reduce((sum, b) => sum + Number(b.stockValue ?? 0), 0)
    : null;
  const active = s.branches.find((b) => b.branch.id === activeBranchId);

  return (
    <>
      <PageHeader
        title={p.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{p.sku}</span>
            {p.trackBatches && (
              <StatusBadge status="BATCH" label={t("inventory.detail.batchTracked")} />
            )}
            {active && (
              <StatusBadge
                status={stockStatusKey(active.status)}
                label={statusLabel(active.status)}
              />
            )}
          </span>
        }
        actions={
          <>
            <BackLink />
            {canSeeMovements && (
              <Button asChild variant="outline">
                <Link href={`/stock-movements/?productId=${p.id}`}>
                  <History /> {t("inventory.movements")}
                </Link>
              </Button>
            )}
            {canEditProduct && (
              <Button asChild variant="outline">
                <Link href={`/products/edit/?id=${p.id}`}>
                  <SquarePen /> {t("inventory.detail.editProduct")}
                </Link>
              </Button>
            )}
            {canAdjust && activeBranchId && (
              <>
                <Button variant="outline" onClick={() => setMode("count")}>
                  <ClipboardCheck /> {t("inventory.count")}
                </Button>
                <Button variant="outline" onClick={() => setMode("out")}>
                  <PackageMinus /> {t("inventory.stockOut")}
                </Button>
                <Button onClick={() => setMode("in")}>
                  <PackagePlus /> {t("inventory.stockIn")}
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label={
            activeBranch
              ? t("inventory.detail.onHandAt", { branch: activeBranch.name })
              : t("inventory.col.onHand")
          }
          value={`${formatQuantity(active?.quantity ?? (activeBranchId ? "0" : s.totalQuantity))} ${p.unit}`}
          hint={
            [
              mainPack &&
                formatPackagedQuantity(
                  active?.quantity ?? (activeBranchId ? "0" : s.totalQuantity),
                  mainPack,
                  p.unit,
                ),
              active?.binLocation && t("inventory.detail.binHint", { bin: active.binLocation }),
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        />
        <StatCard
          label={t("inventory.detail.allBranches")}
          value={`${formatQuantity(s.totalQuantity)} ${p.unit}`}
          hint={t(
            s.branches.length === 1
              ? "inventory.detail.branchesWithStockOne"
              : "inventory.detail.branchesWithStockOther",
            { count: formatNumber(s.branches.length) },
          )}
        />
        <StatCard
          label={t("inventory.detail.reorderLevel")}
          value={active ? `${formatQuantity(active.minStockLevel)} ${p.unit}` : "—"}
          hint={
            activeBranch
              ? t("inventory.detail.atBranch", { branch: activeBranch.name })
              : t("inventory.chooseBranch")
          }
        />
        {totalValue !== null && (
          <StatCard
            label={t("inventory.detail.stockValue")}
            value={formatMoney(totalValue)}
            hint={t("inventory.detail.stockValueHint")}
          />
        )}
      </div>

      <Card className="gap-0 pb-0">
        <CardHeader className="pb-4">
          <CardTitle>{t("inventory.detail.byBranch")}</CardTitle>
          <CardDescription>{t("inventory.detail.byBranchHint")}</CardDescription>
        </CardHeader>
        <DataTable<BranchStock>
          inset
          caption={t("inventory.detail.byBranch")}
          rows={s.branches}
          rowKey={(b) => b.branch.id}
          empty={
            <EmptyState
              title={t("inventory.detail.neverStocked")}
              description={t("inventory.detail.neverStockedHint")}
            />
          }
          columns={[
            {
              key: "branch",
              header: t("inventory.col.branch"),
              cell: (b) => (
                <span className={cn(b.branch.id === activeBranchId && "font-medium")}>
                  {b.branch.name}{" "}
                  <span className="font-mono text-xs text-muted-foreground">{b.branch.code}</span>
                </span>
              ),
            },
            {
              key: "qty",
              header: t("inventory.col.onHand"),
              align: "right",
              cell: (b) => (
                <span className="font-medium">
                  {formatQuantity(b.quantity)}{" "}
                  <span className="text-xs font-normal text-muted-foreground">{p.unit}</span>
                </span>
              ),
            },
            {
              key: "min",
              header: t("inventory.col.reorderAt"),
              align: "right",
              cell: (b) => formatQuantity(b.minStockLevel),
              hideBelow: "sm",
            },
            {
              key: "status",
              header: t("inventory.col.status"),
              cell: (b) => (
                <StatusBadge status={stockStatusKey(b.status)} label={statusLabel(b.status)} />
              ),
              hideBelow: "sm",
            },
            {
              key: "bin",
              header: t("inventory.col.bin"),
              cell: (b) => b.binLocation ?? <span className="text-muted-foreground">—</span>,
              hideBelow: "md",
            },
            ...(showCost
              ? [
                  {
                    key: "cost",
                    header: t("inventory.col.avgCost"),
                    align: "right" as const,
                    cell: (b: BranchStock) => formatMoney(b.averageCost),
                    hideBelow: "lg" as const,
                  },
                  {
                    key: "value",
                    header: t("inventory.col.value"),
                    align: "right" as const,
                    cell: (b: BranchStock) => formatMoney(b.stockValue),
                    hideBelow: "md" as const,
                  },
                ]
              : []),
            {
              key: "moved",
              header: t("inventory.col.lastMovement"),
              cell: (b) => formatDateTime(b.lastMovementAt),
              hideBelow: "lg",
            },
            ...(canAdjust
              ? [
                  {
                    key: "edit",
                    header: <span className="sr-only">{t("inventory.col.actions")}</span>,
                    align: "right" as const,
                    cell: (b: BranchStock) => (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("inventory.detail.editSettingsAt", { branch: b.branch.name })}
                        onClick={() => setEditing(b)}
                      >
                        <Pencil />
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>

      {p.trackBatches && (
        <Card className="gap-0 pb-0">
          <CardHeader className="pb-4">
            <CardTitle>{t("inventory.detail.batches")}</CardTitle>
            <CardDescription>{t("inventory.detail.batchesHint")}</CardDescription>
          </CardHeader>
          <DataTable<StockBatch>
            inset
            caption={t("inventory.detail.batches")}
            rows={[...s.batches].sort((a, b) =>
              (a.expiryDate ?? "9999").localeCompare(b.expiryDate ?? "9999"),
            )}
            rowKey={(b) => b.id}
            empty={<EmptyState title={t("inventory.detail.noBatches")} />}
            columns={[
              {
                key: "batch",
                header: t("inventory.col.batch"),
                cell: (b) => (
                  <div>
                    <p className="font-mono text-xs font-medium">{b.batchNumber}</p>
                    {b.lotNumber && (
                      <p className="text-xs text-muted-foreground">
                        {t("inventory.detail.lot", { lot: b.lotNumber })}
                      </p>
                    )}
                  </div>
                ),
              },
              {
                key: "branch",
                header: t("inventory.col.branch"),
                cell: (b) => b.branch.name,
                hideBelow: "md",
              },
              {
                key: "remaining",
                header: t("inventory.col.remaining"),
                align: "right",
                cell: (b) => (
                  <span>
                    {formatQuantity(b.quantityRemaining)}
                    <span className="text-xs text-muted-foreground">
                      {" "}
                      / {formatQuantity(b.quantityReceived)}
                    </span>
                  </span>
                ),
              },
              {
                key: "expiry",
                header: t("inventory.col.expiry"),
                cell: (b) => <Expiry batch={b} />,
              },
              {
                key: "received",
                header: t("inventory.col.received"),
                cell: (b) => formatDateTime(b.receivedAt),
                hideBelow: "lg",
              },
              ...(s.batches.some((b) => b.unitCost !== null)
                ? [
                    {
                      key: "cost",
                      header: t("inventory.col.unitCost"),
                      align: "right" as const,
                      cell: (b: StockBatch) => formatMoney(b.unitCost),
                      hideBelow: "md" as const,
                    },
                  ]
                : []),
            ]}
          />
        </Card>
      )}

      {editing && (
        <StockSettingsDialog
          open
          onOpenChange={(o) => !o && setEditing(null)}
          productId={p.id}
          productName={p.name}
          branchId={editing.branch.id}
          branchName={editing.branch.name}
          unit={p.unit}
          current={{ minStockLevel: editing.minStockLevel, binLocation: editing.binLocation }}
        />
      )}
      {mode && activeBranchId && (
        <StockAdjustmentSheet
          key={`${mode}-${product.data?.id ?? ""}`}
          mode={mode}
          branchId={activeBranchId}
          branchName={activeBranch?.name}
          initialProduct={product.data ?? null}
          open
          onOpenChange={(o) => !o && setMode(null)}
        />
      )}
    </>
  );
}

function Expiry({ batch }: { batch: StockBatch }) {
  const t = useT();
  if (!batch.expiryDate)
    return <span className="text-muted-foreground">{t("inventory.detail.noExpiry")}</span>;
  const d = batch.daysToExpiry;
  return (
    <span className="flex flex-wrap items-center gap-2">
      {formatBusinessDate(batch.expiryDate)}
      {d !== null && d < 0 && <StatusBadge status="OUT_OF_STOCK" label={t("inventory.expired")} />}
      {d !== null && d >= 0 && d <= 30 && (
        <StatusBadge
          status="LOW_STOCK"
          label={d === 0 ? t("inventory.today") : t("inventory.daysLeft", { days: d })}
        />
      )}
    </span>
  );
}

function BackLink() {
  const t = useT();
  return (
    <Button asChild variant="ghost">
      <Link href="/inventory">
        <ArrowLeft /> {t("inventory.title")}
      </Link>
    </Button>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-72" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}
