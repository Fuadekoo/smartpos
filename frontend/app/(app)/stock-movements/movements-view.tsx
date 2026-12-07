"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CalendarRange, X } from "lucide-react";
import Link from "next/link";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { changeTone, signed } from "@/components/inventory/quantity";
import { PageHeader } from "@/components/layout/page-header";
import { ProductPicker } from "@/components/products/product-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useT, useTDynamic } from "@/hooks/use-t";
import { useUrlState } from "@/hooks/use-url-state";
import { productsApi } from "@/lib/api/catalog";
import {
  MOVEMENT_TYPES,
  type MovementType,
  REFERENCE_TYPES,
  type ReferenceType,
  type StockMovement,
  stockMovementsApi,
} from "@/lib/api/inventory";
import { businessDayBounds, businessToday, presetRange } from "@/lib/dates";
import { formatDateTime, formatMoney, formatQuantity, humanize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePermission } from "@/stores/auth-store";

/** Translated labels for movement and source-document types (English fallback for unknowns). */
function useTypeLabels() {
  const tDynamic = useTDynamic();
  return {
    typeLabel: (type: string) => tDynamic(`inventory.movementType.${type}`, humanize(type)),
    referenceTypeLabel: (type: string) =>
      tDynamic(`inventory.referenceType.${type}`, humanize(type)),
  };
}

/** Links a movement to the document that caused it, where that page exists. */
function referenceHref(m: StockMovement): string | null {
  if (!m.referenceId) return null;
  switch (m.referenceType) {
    case "SALE":
      return `/sales/view/?id=${m.referenceId}`;
    case "STOCK_TRANSFER":
      return `/transfers/view/?id=${m.referenceId}`;
    case "STOCK_ADJUSTMENT":
    case "OPENING":
      return `/inventory/?tab=adjustments&adj=${m.referenceId}`;
    default:
      return null;
  }
}

export function MovementsView() {
  const t = useT();
  const { typeLabel, referenceTypeLabel } = useTypeLabels();
  const url = useUrlState();
  const { branchId, branch } = useActiveBranch();
  const canPickProducts = usePermission("products:view");

  const productId = url.get("productId");
  const referenceId = url.get("referenceId");
  const referenceLabel = url.get("ref");
  const type = url.get("type") ?? "all";
  const referenceType = url.get("referenceType") ?? "all";
  const from = url.get("from");
  const to = url.get("to");
  const range = from && to ? { from, to } : null;

  const query = {
    page: url.page,
    branchId,
    productId,
    referenceId,
    type: type === "all" ? undefined : (type as MovementType),
    referenceType: referenceType === "all" ? undefined : (referenceType as ReferenceType),
    ...(range ? businessDayBounds(range) : {}),
  };
  const movements = useQuery({
    queryKey: ["stock-movements", "list", query],
    queryFn: () => stockMovementsApi.list(query),
    placeholderData: keepPreviousData,
  });
  const product = useQuery({
    queryKey: ["product", productId],
    queryFn: () => productsApi.get(productId!),
    enabled: Boolean(productId) && canPickProducts,
  });
  const productName =
    product.data?.name ??
    movements.data?.items.find((m) => m.product.id === productId)?.product.name;
  const rows = movements.data?.items;
  const showCost = Boolean(rows?.some((m) => m.totalCost !== null));
  const filtered =
    Boolean(productId || referenceId || range) || type !== "all" || referenceType !== "all";

  return (
    <>
      <PageHeader
        title={t("inventory.movements.title")}
        description={
          productName
            ? branch
              ? t("inventory.movements.descProductAt", {
                  product: productName,
                  branch: branch.name,
                })
              : t("inventory.movements.descProduct", { product: productName })
            : branch
              ? t("inventory.movements.descriptionAt", { branch: branch.name })
              : t("inventory.movements.description")
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {canPickProducts ? (
          <div className="flex items-center gap-1 sm:w-72">
            <ProductPicker
              value={product.data ?? null}
              onChange={(p) => url.set({ productId: p.id })}
              placeholder={
                productId
                  ? (productName ?? t("inventory.movements.filteredProduct"))
                  : t("inventory.movements.allProducts")
              }
            />
            {productId && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("inventory.movements.clearProduct")}
                onClick={() => url.set({ productId: null })}
              >
                <X />
              </Button>
            )}
          </div>
        ) : (
          productId && (
            <FilterChip
              label={t("inventory.movements.productChip", {
                name: productName ?? t("inventory.movements.selected"),
              })}
              onClear={() => url.set({ productId: null })}
            />
          )
        )}
        {referenceId && (
          <FilterChip
            label={t("inventory.movements.documentChip", {
              name: referenceLabel ?? t("inventory.movements.selected"),
            })}
            onClear={() => url.set({ referenceId: null, ref: null })}
          />
        )}
        <Select value={type} onValueChange={(v) => url.set({ type: v === "all" ? null : v })}>
          <SelectTrigger className="sm:w-44" aria-label={t("inventory.movements.type")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("inventory.movements.allTypes")}</SelectItem>
            {MOVEMENT_TYPES.map((m) => (
              <SelectItem key={m} value={m}>
                {typeLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={referenceType}
          onValueChange={(v) => url.set({ referenceType: v === "all" ? null : v })}
        >
          <SelectTrigger className="sm:w-44" aria-label={t("inventory.movements.source")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("inventory.movements.allSources")}</SelectItem>
            {REFERENCE_TYPES.map((r) => (
              <SelectItem key={r} value={r}>
                {referenceTypeLabel(r)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {range ? (
          <div className="flex items-center gap-1">
            <DateRangePicker
              value={range}
              onChange={(r) => url.set({ from: r.from, to: r.to })}
              className="sm:w-60"
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("inventory.movements.clearDates")}
              onClick={() => url.set({ from: null, to: null })}
            >
              <X />
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            className="justify-start font-normal"
            onClick={() => {
              const r = presetRange("last30", businessToday());
              url.set({ from: r.from, to: r.to });
            }}
          >
            <CalendarRange className="text-muted-foreground" /> {t("inventory.movements.anyDate")}
          </Button>
        )}
      </div>

      <Card className="gap-0 py-0">
        {movements.isError ? (
          <QueryError error={movements.error} onRetry={() => void movements.refetch()} />
        ) : (
          <>
            <DataTable<StockMovement>
              inset
              caption={t("inventory.movements.title")}
              loading={movements.isPending}
              rows={rows}
              rowKey={(m) => m.id}
              empty={
                <EmptyState
                  title={t("inventory.movements.empty")}
                  description={t(
                    filtered
                      ? "inventory.movements.emptyFiltered"
                      : "inventory.movements.emptyHint",
                  )}
                />
              }
              columns={[
                {
                  key: "date",
                  header: t("inventory.col.date"),
                  cell: (m) => (
                    <span className="whitespace-nowrap">{formatDateTime(m.createdAt)}</span>
                  ),
                  hideBelow: "sm",
                },
                {
                  key: "product",
                  header: t("inventory.col.product"),
                  cell: (m) => (
                    <div className="min-w-0">
                      <p className="font-medium">{m.product.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {m.product.sku}
                        {m.batch && ` · ${t("inventory.batchNo", { number: m.batch.batchNumber })}`}
                        {!branchId && ` · ${m.branch.code}`}
                      </p>
                      <p className="text-xs text-muted-foreground sm:hidden">
                        {formatDateTime(m.createdAt)}
                      </p>
                    </div>
                  ),
                },
                {
                  key: "type",
                  header: t("inventory.col.type"),
                  cell: (m) => <StatusBadge status={m.type} label={typeLabel(m.type)} />,
                  hideBelow: "md",
                },
                {
                  key: "change",
                  header: t("inventory.col.change"),
                  align: "right",
                  cell: (m) => (
                    <span className={cn("font-semibold", changeTone(m.quantityChange))}>
                      {signed(m.quantityChange, formatQuantity)}
                    </span>
                  ),
                },
                {
                  key: "balance",
                  header: t("inventory.col.beforeAfter"),
                  align: "right",
                  cell: (m) => (
                    <span className="whitespace-nowrap text-muted-foreground">
                      {formatQuantity(m.quantityBefore)} →{" "}
                      <span className="text-foreground">{formatQuantity(m.quantityAfter)}</span>
                    </span>
                  ),
                  hideBelow: "sm",
                },
                ...(showCost
                  ? [
                      {
                        key: "cost",
                        header: t("inventory.col.cost"),
                        align: "right" as const,
                        cell: (m: StockMovement) => formatMoney(m.totalCost),
                        hideBelow: "lg" as const,
                      },
                    ]
                  : []),
                {
                  key: "reference",
                  header: t("inventory.col.reference"),
                  cell: (m) => <Reference movement={m} />,
                  hideBelow: "md",
                },
                {
                  key: "user",
                  header: t("inventory.col.by"),
                  cell: (m) => m.performedBy.name,
                  hideBelow: "lg",
                },
              ]}
            />
            <DataPagination pagination={movements.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>
    </>
  );
}

function Reference({ movement: m }: { movement: StockMovement }) {
  const { referenceTypeLabel } = useTypeLabels();
  const href = referenceHref(m);
  const label = m.referenceNo ?? referenceTypeLabel(m.referenceType);
  return (
    <div className="min-w-0">
      {href ? (
        <Button asChild variant="link" className="h-auto p-0 font-mono text-xs">
          <Link href={href}>{label}</Link>
        </Button>
      ) : (
        <span className="font-mono text-xs">{label}</span>
      )}
      {m.note && (
        <p className="max-w-56 truncate text-xs text-muted-foreground" title={m.note}>
          {m.note}
        </p>
      )}
    </div>
  );
}

function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  const t = useT();
  return (
    <Badge variant="secondary" className="h-8 gap-1 pr-1 text-sm font-normal">
      {label}
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("inventory.movements.clearChip", { label })}
        onClick={onClear}
      >
        <X />
      </Button>
    </Badge>
  );
}
