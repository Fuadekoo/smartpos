"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { SupplierFormDialog } from "@/components/purchasing/supplier-form-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUrlState } from "@/hooks/use-url-state";
import { type Supplier, suppliersApi } from "@/lib/api/purchasing";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePermission } from "@/stores/auth-store";

const STATUSES = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "all", label: "All suppliers" },
];
const SORTS = [
  { value: "name", label: "Name A–Z" },
  { value: "balance", label: "Highest balance" },
  { value: "newest", label: "Newest first" },
];
const SORT_QUERY = {
  name: { sortBy: "name", sortOrder: "asc" },
  balance: { sortBy: "currentBalance", sortOrder: "desc" },
  newest: { sortBy: "createdAt", sortOrder: "desc" },
} as const;

export function SuppliersView() {
  const router = useRouter();
  const url = useUrlState();
  const canManage = usePermission("suppliers:manage");
  const [adding, setAdding] = useState(false);

  const search = url.get("q") ?? "";
  const status = url.get("status") ?? "active";
  const owed = url.get("owed") === "1";
  const sort = (url.get("sort") ?? "name") as keyof typeof SORT_QUERY;

  const query = {
    page: url.page,
    search: search || undefined,
    isActive: status === "all" ? undefined : status === "active",
    hasBalance: owed || undefined,
    ...(SORT_QUERY[sort] ?? SORT_QUERY.name),
  };
  const suppliers = useQuery({
    queryKey: ["suppliers", "list", query],
    queryFn: () => suppliersApi.list(query),
    placeholderData: keepPreviousData,
  });
  const filtered = Boolean(search) || status !== "active" || owed;

  return (
    <>
      <PageHeader
        title="Suppliers"
        description="Who you buy from, their terms, and what you owe them."
        actions={
          canManage && (
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add supplier
            </Button>
          )
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="Name, code, phone or TIN"
          label="Search suppliers"
        />
        <Select
          value={status}
          onValueChange={(v) => url.set({ status: v === "active" ? null : v })}
        >
          <SelectTrigger className="sm:w-40" aria-label="Status">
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
          value={owed ? "owed" : "any"}
          onValueChange={(v) => url.set({ owed: v === "owed" ? 1 : null })}
        >
          <SelectTrigger className="sm:w-44" aria-label="Balance">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any balance</SelectItem>
            <SelectItem value="owed">We owe money</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => url.set({ sort: v === "name" ? null : v })}>
          <SelectTrigger className="sm:w-44" aria-label="Sort by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card className="gap-0 py-0">
        {suppliers.isError ? (
          <QueryError error={suppliers.error} onRetry={() => void suppliers.refetch()} />
        ) : (
          <>
            <DataTable<Supplier>
              inset
              caption="Suppliers"
              loading={suppliers.isPending}
              rows={suppliers.data?.items}
              rowKey={(s) => s.id}
              onRowClick={(s) => router.push(`/suppliers/view/?id=${s.id}`)}
              empty={
                <EmptyState
                  icon={<Truck />}
                  title={filtered ? "No suppliers match" : "No suppliers yet"}
                  description={
                    filtered
                      ? "Try a different search or filter."
                      : "Add the companies you buy stock from."
                  }
                  action={
                    !filtered &&
                    canManage && (
                      <Button onClick={() => setAdding(true)}>
                        <Plus /> Add supplier
                      </Button>
                    )
                  }
                />
              }
              columns={[
                {
                  key: "name",
                  header: "Supplier",
                  cell: (s) => (
                    <div className="min-w-0">
                      <p className="font-medium">{s.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">{s.code}</p>
                    </div>
                  ),
                },
                {
                  key: "contact",
                  header: "Contact",
                  cell: (s) =>
                    s.contactPerson || s.phone ? (
                      <div>
                        {s.contactPerson && <p>{s.contactPerson}</p>}
                        {s.phone && <p className="text-xs text-muted-foreground">{s.phone}</p>}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    ),
                  hideBelow: "md",
                },
                {
                  key: "city",
                  header: "City",
                  cell: (s) => s.city ?? <span className="text-muted-foreground">—</span>,
                  hideBelow: "lg",
                },
                {
                  key: "terms",
                  header: "Terms",
                  cell: (s) =>
                    s.paymentTermsDays > 0 ? `${s.paymentTermsDays} days` : "On delivery",
                  hideBelow: "lg",
                },
                {
                  key: "purchases",
                  header: "Purchases",
                  align: "right",
                  cell: (s) => formatNumber(s.purchaseCount),
                  hideBelow: "lg",
                },
                {
                  key: "status",
                  header: "Status",
                  cell: (s) => <StatusBadge status={s.isActive ? "ACTIVE" : "INACTIVE"} />,
                  hideBelow: "sm",
                },
                {
                  key: "balance",
                  header: "Balance",
                  align: "right",
                  cell: (s) => (
                    <span
                      className={cn(
                        "font-medium",
                        Number(s.currentBalance) === 0 && "font-normal text-muted-foreground",
                      )}
                    >
                      {formatMoney(s.currentBalance)}
                    </span>
                  ),
                },
              ]}
            />
            <DataPagination pagination={suppliers.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      {canManage && (
        <SupplierFormDialog
          open={adding}
          onOpenChange={setAdding}
          onSaved={(s) => router.push(`/suppliers/view/?id=${s.id}`)}
        />
      )}
    </>
  );
}
