"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useUrlState } from "@/hooks/use-url-state";
import type { SaleSummary } from "@/lib/api/pos";
import { salesApi } from "@/lib/api/sales";
import { businessDayBounds, businessToday, presetRange } from "@/lib/dates";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";

const STATUSES = [
  { value: "all", label: "All statuses" },
  { value: "COMPLETED", label: "Completed" },
  { value: "PARTIALLY_RETURNED", label: "Partially returned" },
  { value: "RETURNED", label: "Returned" },
  { value: "CANCELLED", label: "Cancelled" },
];

export function SalesView() {
  const router = useRouter();
  const url = useUrlState();
  const { branchId } = useActiveBranch();
  const viewAll = useAuthStore((s) => s.permissions.has("sales:view_all"));

  const fallback = presetRange("last30", businessToday());
  const range = { from: url.get("from") ?? fallback.from, to: url.get("to") ?? fallback.to };
  const search = url.get("q") ?? "";
  const status = url.get("status") ?? "all";

  const query = {
    page: url.page,
    search: search || undefined,
    status: status === "all" ? undefined : status,
    branchId,
    ...businessDayBounds(range),
  };
  const sales = useQuery({
    queryKey: ["sales", query],
    queryFn: () => salesApi.list(query),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Sales"
        description={
          viewAll ? "Every completed, returned and cancelled sale." : "Sales you have rung up."
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="Receipt or invoice number"
          label="Search sales"
        />
        <DateRangePicker
          value={range}
          onChange={(r) => url.set({ from: r.from, to: r.to })}
          className="sm:w-60"
        />
        <Select value={status} onValueChange={(v) => url.set({ status: v === "all" ? null : v })}>
          <SelectTrigger className="sm:w-48" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card className="gap-0 py-0">
        {sales.isError ? (
          <QueryError error={sales.error} onRetry={() => void sales.refetch()} />
        ) : (
          <>
            <DataTable<SaleSummary>
              inset
              caption="Sales"
              loading={sales.isPending}
              rows={sales.data?.items}
              rowKey={(s) => s.id}
              onRowClick={(s) => router.push(`/sales/view/?id=${s.id}`)}
              empty={
                <EmptyState
                  title="No sales found"
                  description="Try a different date range, status or search."
                />
              }
              columns={[
                {
                  key: "receipt",
                  header: "Receipt",
                  cell: (s) => (
                    <span className="font-mono text-xs">
                      {s.receiptNumber ?? s.invoiceNumber ?? "—"}
                    </span>
                  ),
                },
                {
                  key: "date",
                  header: "Date",
                  cell: (s) => formatDateTime(s.completedAt ?? s.createdAt),
                },
                {
                  key: "cashier",
                  header: "Cashier",
                  cell: (s) => s.cashier.name,
                  hideBelow: "md",
                },
                {
                  key: "customer",
                  header: "Customer",
                  cell: (s) =>
                    s.customer?.name ?? <span className="text-muted-foreground">Walk-in</span>,
                  hideBelow: "lg",
                },
                {
                  key: "items",
                  header: "Items",
                  align: "right",
                  cell: (s) => formatNumber(s.itemCount),
                  hideBelow: "md",
                },
                {
                  key: "status",
                  header: "Status",
                  cell: (s) => (
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge status={s.status} />
                      {s.isCreditSale && Number(s.amountDue) > 0 && (
                        <StatusBadge status="PARTIALLY_PAID" label="On credit" />
                      )}
                    </div>
                  ),
                },
                {
                  key: "total",
                  header: "Total",
                  align: "right",
                  cell: (s) => <span className="font-medium">{formatMoney(s.grandTotal)}</span>,
                },
              ]}
            />
            <DataPagination pagination={sales.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>
    </>
  );
}
