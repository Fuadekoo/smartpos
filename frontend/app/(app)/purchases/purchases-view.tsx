"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ClipboardList, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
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
import { useUrlState } from "@/hooks/use-url-state";
import { type PurchaseSummary, purchasesApi, suppliersApi } from "@/lib/api/purchasing";
import { businessDayBounds, businessToday, presetRange } from "@/lib/dates";
import { formatBusinessDate, formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { usePermission } from "@/stores/auth-store";

const STATUSES = [
  { value: "all", label: "All statuses" },
  { value: "DRAFT", label: "Draft" },
  { value: "ORDERED", label: "Ordered" },
  { value: "PARTIALLY_RECEIVED", label: "Partially received" },
  { value: "RECEIVED", label: "Received" },
  { value: "CLOSED", label: "Closed" },
  { value: "CANCELLED", label: "Cancelled" },
];

const PAYMENT_STATUSES = [
  { value: "all", label: "Any payment" },
  { value: "PENDING", label: "Unpaid" },
  { value: "PARTIALLY_PAID", label: "Partially paid" },
  { value: "PAID", label: "Paid" },
];

export function PurchasesView() {
  const router = useRouter();
  const url = useUrlState();
  const { branchId: activeBranchId, branches, allowAll } = useActiveBranch();
  const canCreate = usePermission("purchases:create");

  const fallback = presetRange("last90", businessToday());
  const range = { from: url.get("from") ?? fallback.from, to: url.get("to") ?? fallback.to };
  const search = url.get("q") ?? "";
  const status = url.get("status") ?? "all";
  const paymentStatus = url.get("payment") ?? "all";
  const supplierId = url.get("supplier");
  const branchParam = url.get("branch") ?? activeBranchId ?? "all";
  const branchId = branchParam === "all" ? null : branchParam;

  const supplier = useQuery({
    queryKey: ["supplier", supplierId],
    queryFn: () => suppliersApi.get(supplierId!),
    enabled: Boolean(supplierId),
    staleTime: 60_000,
  });

  const query = {
    page: url.page,
    search: search || undefined,
    status: status === "all" ? undefined : status,
    paymentStatus: paymentStatus === "all" ? undefined : paymentStatus,
    supplierId,
    branchId,
    ...businessDayBounds(range),
  };
  const purchases = useQuery({
    queryKey: ["purchases", query],
    queryFn: () => purchasesApi.list(query),
    placeholderData: keepPreviousData,
  });

  const filtered =
    Boolean(search) || status !== "all" || paymentStatus !== "all" || Boolean(supplierId);

  return (
    <>
      <PageHeader
        title="Purchases"
        description="Purchase orders, deliveries and what you owe on them."
        actions={
          canCreate && (
            <Button asChild>
              <Link href="/purchases/edit/">
                <Plus /> New purchase order
              </Link>
            </Button>
          )
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="PO, invoice no. or supplier"
          label="Search purchases"
        />
        <DateRangePicker
          value={range}
          onChange={(r) => url.set({ from: r.from, to: r.to })}
          className="sm:w-60"
        />
        <SupplierPicker
          value={
            supplierId ? (supplier.data ?? { id: supplierId, code: "", name: "Loading…" }) : null
          }
          onChange={(s) => url.set({ supplier: s?.id ?? null })}
          allowClear
          className="sm:w-56"
        />
        <Select value={status} onValueChange={(v) => url.set({ status: v === "all" ? null : v })}>
          <SelectTrigger className="sm:w-44" aria-label="Order status">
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
        <Select
          value={paymentStatus}
          onValueChange={(v) => url.set({ payment: v === "all" ? null : v })}
        >
          <SelectTrigger className="sm:w-40" aria-label="Payment status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAYMENT_STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {branches.length > 1 && (
          <Select
            value={branchParam}
            onValueChange={(v) => url.set({ branch: v === activeBranchId ? null : v })}
          >
            <SelectTrigger className="sm:w-44" aria-label="Branch">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {allowAll && <SelectItem value="all">All branches</SelectItem>}
              {branches.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <Card className="gap-0 py-0">
        {purchases.isError ? (
          <QueryError error={purchases.error} onRetry={() => void purchases.refetch()} />
        ) : (
          <>
            <DataTable<PurchaseSummary>
              inset
              caption="Purchase orders"
              loading={purchases.isPending}
              rows={purchases.data?.items}
              rowKey={(p) => p.id}
              onRowClick={(p) => router.push(`/purchases/view/?id=${p.id}`)}
              empty={
                <EmptyState
                  icon={<ClipboardList />}
                  title={filtered ? "No purchases match" : "No purchase orders yet"}
                  description={
                    filtered
                      ? "Try a different date range, status, supplier or search."
                      : "Create a purchase order to restock from a supplier."
                  }
                  action={
                    !filtered &&
                    canCreate && (
                      <Button asChild>
                        <Link href="/purchases/edit/">
                          <Plus /> New purchase order
                        </Link>
                      </Button>
                    )
                  }
                />
              }
              columns={[
                {
                  key: "number",
                  header: "PO",
                  cell: (p) => (
                    <div>
                      <p className="font-mono text-xs font-medium">{p.purchaseNumber}</p>
                      {p.supplierInvoiceNumber && (
                        <p className="text-xs text-muted-foreground">
                          Inv. {p.supplierInvoiceNumber}
                        </p>
                      )}
                    </div>
                  ),
                },
                {
                  key: "date",
                  header: "Ordered",
                  cell: (p) => formatDateTime(p.orderDate),
                  hideBelow: "md",
                },
                {
                  key: "supplier",
                  header: "Supplier",
                  cell: (p) => <span className="font-medium">{p.supplier.name}</span>,
                },
                {
                  key: "branch",
                  header: "Branch",
                  cell: (p) => p.branch.name,
                  hideBelow: "lg",
                },
                {
                  key: "expected",
                  header: "Expected",
                  cell: (p) => (p.expectedDate ? formatBusinessDate(p.expectedDate) : "—"),
                  hideBelow: "lg",
                },
                {
                  key: "items",
                  header: "Lines",
                  align: "right",
                  cell: (p) => formatNumber(p.itemCount),
                  hideBelow: "lg",
                },
                {
                  key: "status",
                  header: "Status",
                  cell: (p) => (
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge status={p.status} />
                      {!["DRAFT", "CANCELLED"].includes(p.status) && (
                        <StatusBadge
                          status={p.paymentStatus}
                          label={p.paymentStatus === "PENDING" ? "Unpaid" : undefined}
                          className="hidden sm:inline-flex"
                        />
                      )}
                    </div>
                  ),
                },
                {
                  key: "due",
                  header: "Due",
                  align: "right",
                  cell: (p) =>
                    Number(p.amountDue) > 0 ? (
                      formatMoney(p.amountDue)
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    ),
                  hideBelow: "md",
                },
                {
                  key: "total",
                  header: "Total",
                  align: "right",
                  cell: (p) => <span className="font-medium">{formatMoney(p.grandTotal)}</span>,
                },
              ]}
            />
            <DataPagination pagination={purchases.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>
    </>
  );
}
