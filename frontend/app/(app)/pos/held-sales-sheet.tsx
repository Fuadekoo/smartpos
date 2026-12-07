"use client";

import { useQuery } from "@tanstack/react-query";
import { PauseCircle, Play } from "lucide-react";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/use-t";
import { posApi, type SaleSummary } from "@/lib/api/pos";
import { formatMoney, formatNumber } from "@/lib/format";
import { timeAgo } from "./i18n-helpers";

/** Parked sales for this branch; resuming one loads it into the cart. */
export function HeldSalesSheet({
  open,
  onOpenChange,
  branchId,
  resumingId,
  onResume,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string;
  resumingId: string | null;
  onResume: (sale: SaleSummary) => void;
}) {
  const t = useT();
  const held = useQuery({
    queryKey: ["pos", "held", branchId],
    queryFn: () => posApi.heldCarts(branchId),
    enabled: open,
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{t("pos.heldSales")}</SheetTitle>
          <SheetDescription>{t("pos.held.hint")}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-4 pb-4">
          {held.isError ? (
            <QueryError error={held.error} onRetry={() => void held.refetch()} />
          ) : held.isPending ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-20 w-full" />
              ))}
            </div>
          ) : held.data.items.length === 0 ? (
            <EmptyState
              icon={<PauseCircle />}
              title={t("pos.held.emptyTitle")}
              description={t("pos.held.emptyHint")}
            />
          ) : (
            <ul className="space-y-2">
              {held.data.items.map((sale) => (
                <li key={sale.id} className="flex items-center gap-3 rounded-lg border p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {sale.holdLabel || sale.customer?.name || t("pos.held.unnamed")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("pos.held.items", { count: formatNumber(sale.itemCount) })} ·{" "}
                      {formatMoney(sale.grandTotal)}
                      {sale.heldAt && ` · ${timeAgo(t, sale.heldAt)}`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("pos.held.by", { name: sale.cashier.name })}
                    </p>
                  </div>
                  <Button size="sm" onClick={() => onResume(sale)} disabled={resumingId !== null}>
                    <Play />{" "}
                    {resumingId === sale.id ? t("pos.held.resuming") : t("pos.held.resume")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
