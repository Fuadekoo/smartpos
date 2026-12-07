"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { DataTable } from "@/components/data/data-table";
import { QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useT, useTDynamic } from "@/hooks/use-t";
import { inventoryApi, REASON_LABELS, type StockAdjustment } from "@/lib/api/inventory";
import { formatDateTime, formatMoney, formatQuantity, humanize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePermission } from "@/stores/auth-store";
import { changeTone, signed } from "./quantity";

type AdjustmentLine = StockAdjustment["items"][number];

/** Read-only view of one stock adjustment document. */
export function AdjustmentSheet({
  adjustmentId,
  onClose,
}: {
  adjustmentId: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const tDynamic = useTDynamic();
  const canSeeMovements = usePermission("stock_movements:view");
  const adjustment = useQuery({
    queryKey: ["inventory", "adjustment", adjustmentId],
    queryFn: () => inventoryApi.adjustment(adjustmentId!),
    enabled: Boolean(adjustmentId),
  });
  const a = adjustment.data;

  return (
    <Sheet open={Boolean(adjustmentId)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>
            {a
              ? t("inventory.adj.title", { number: a.adjustmentNumber })
              : t("inventory.adj.fallbackTitle")}
          </SheetTitle>
          <SheetDescription>
            {a
              ? t("inventory.adj.meta", {
                  date: formatDateTime(a.createdAt),
                  branch: a.branch.name,
                  name: a.createdBy.name,
                })
              : t("inventory.loading")}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4">
          {adjustment.isError ? (
            <QueryError error={adjustment.error} onRetry={() => void adjustment.refetch()} />
          ) : !a ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-muted-foreground">{t("inventory.reason")}</dt>
                  <dd>
                    <StatusBadge
                      status={a.reason}
                      label={tDynamic(
                        `inventory.reason.${a.reason}`,
                        REASON_LABELS[a.reason] ?? humanize(a.reason),
                      )}
                    />
                  </dd>
                </div>
                {a.totalValueChange !== null && (
                  <div>
                    <dt className="text-muted-foreground">{t("inventory.col.valueChange")}</dt>
                    <dd className={cn("font-medium tabular-nums", changeTone(a.totalValueChange))}>
                      {Number(a.totalValueChange) > 0 ? "+" : ""}
                      {formatMoney(a.totalValueChange)}
                    </dd>
                  </div>
                )}
                {a.note && (
                  <div className="col-span-2">
                    <dt className="text-muted-foreground">{t("inventory.note")}</dt>
                    <dd>{a.note}</dd>
                  </div>
                )}
              </dl>
              <div className="rounded-lg border">
                <DataTable<AdjustmentLine>
                  caption={t("inventory.adj.items")}
                  rows={a.items}
                  rowKey={(i, idx) => `${i.product.id}-${i.batch?.id ?? idx}`}
                  columns={[
                    {
                      key: "product",
                      header: t("inventory.col.product"),
                      cell: (i) => (
                        <div>
                          <p className="font-medium">{i.product.name}</p>
                          <p className="font-mono text-xs text-muted-foreground">
                            {i.product.sku}
                            {i.batch &&
                              ` · ${t("inventory.batchNo", { number: i.batch.batchNumber })}`}
                          </p>
                        </div>
                      ),
                    },
                    {
                      key: "before",
                      header: t("inventory.col.before"),
                      align: "right",
                      cell: (i) => formatQuantity(i.quantityBefore),
                      hideBelow: "sm",
                    },
                    {
                      key: "change",
                      header: t("inventory.col.change"),
                      align: "right",
                      cell: (i) => (
                        <span className={cn("font-medium", changeTone(i.quantityChange))}>
                          {signed(i.quantityChange, formatQuantity)}
                        </span>
                      ),
                    },
                    {
                      key: "after",
                      header: t("inventory.col.after"),
                      align: "right",
                      cell: (i) => formatQuantity(i.quantityAfter),
                    },
                    ...(a.items.some((i) => i.unitCost !== null)
                      ? [
                          {
                            key: "cost",
                            header: t("inventory.col.unitCost"),
                            align: "right" as const,
                            cell: (i: AdjustmentLine) => formatMoney(i.unitCost),
                            hideBelow: "md" as const,
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
            </>
          )}
        </div>
        {a && canSeeMovements && (
          <SheetFooter>
            <Button asChild variant="outline">
              <Link
                href={`/stock-movements/?referenceId=${a.id}&ref=${encodeURIComponent(a.adjustmentNumber)}`}
              >
                {t("inventory.adj.viewMovements")}
              </Link>
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
