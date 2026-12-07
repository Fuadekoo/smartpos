"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CustomerFormDialog } from "@/components/customers/customer-form-dialog";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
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
import { type Customer, customersApi, type CustomersQuery } from "@/lib/api/customers";
import { formatMoney } from "@/lib/format";
import { toCents } from "@/lib/money";
import { Balance } from "@/components/customers/balance";
import { usePermission } from "@/stores/auth-store";

const STATUSES = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "all", label: "All customers" },
];
const BALANCES = [
  { value: "all", label: "Any balance" },
  { value: "owing", label: "Owes money" },
];
const SORTS = [
  { value: "name", label: "Name A–Z" },
  { value: "-currentBalance", label: "Highest balance" },
  { value: "-createdAt", label: "Newest first" },
  { value: "code", label: "Code" },
] as const;

export function CustomersView() {
  const router = useRouter();
  const url = useUrlState();
  const { branchId } = useActiveBranch();
  const canManage = usePermission("customers:manage");
  const [creating, setCreating] = useState(false);

  const search = url.get("q") ?? "";
  const status = url.get("status") ?? "active";
  const balance = url.get("balance") ?? "all";
  const sort = url.get("sort") ?? "name";

  const query: CustomersQuery = {
    page: url.page,
    search: search || undefined,
    isActive: status === "all" ? undefined : status === "active",
    hasBalance: balance === "owing" ? true : undefined,
    sortBy: sort.replace("-", "") as CustomersQuery["sortBy"],
    sortOrder: sort.startsWith("-") ? "desc" : "asc",
  };
  const customers = useQuery({
    queryKey: ["customers", "list", query],
    queryFn: () => customersApi.list(query),
    placeholderData: keepPreviousData,
  });
  const filtered = Boolean(search) || status !== "active" || balance !== "all";

  return (
    <>
      <PageHeader
        title="Customers"
        description="Customer accounts, credit balances and purchase history."
        actions={
          canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New customer
            </Button>
          )
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="Name, code, phone, TIN or card"
          label="Search customers"
        />
        <FilterSelect
          label="Status"
          value={status}
          options={STATUSES}
          onChange={(v) => url.set({ status: v === "active" ? null : v })}
        />
        <FilterSelect
          label="Balance"
          value={balance}
          options={BALANCES}
          onChange={(v) => url.set({ balance: v === "all" ? null : v })}
        />
        <FilterSelect
          label="Sort by"
          value={sort}
          options={SORTS}
          onChange={(v) => url.set({ sort: v === "name" ? null : v })}
        />
      </div>

      <Card className="gap-0 py-0">
        {customers.isError ? (
          <QueryError error={customers.error} onRetry={() => void customers.refetch()} />
        ) : (
          <>
            <DataTable<Customer>
              inset
              caption="Customers"
              loading={customers.isPending}
              rows={customers.data?.items}
              rowKey={(c) => c.id}
              onRowClick={(c) => router.push(`/customers/view/?id=${c.id}`)}
              empty={
                <EmptyState
                  icon={<Users />}
                  title={filtered ? "No matching customers" : "No customers yet"}
                  description={
                    filtered
                      ? "Try a different search or filter."
                      : "Register customers to sell on credit and track their purchases."
                  }
                  action={
                    !filtered &&
                    canManage && (
                      <Button size="sm" onClick={() => setCreating(true)}>
                        <Plus /> New customer
                      </Button>
                    )
                  }
                />
              }
              columns={[
                {
                  key: "code",
                  header: "Code",
                  cell: (c) => <span className="font-mono text-xs">{c.code}</span>,
                  hideBelow: "sm",
                },
                {
                  key: "name",
                  header: "Name",
                  cell: (c) => (
                    <div className="min-w-0">
                      <p className="truncate font-medium">{c.name}</p>
                      <p className="text-xs text-muted-foreground sm:hidden">
                        {c.code}
                        {c.phone && ` · ${c.phone}`}
                      </p>
                      {c.type === "BUSINESS" && (
                        <p className="hidden text-xs text-muted-foreground sm:block">Business</p>
                      )}
                    </div>
                  ),
                },
                {
                  key: "phone",
                  header: "Phone",
                  cell: (c) => c.phone ?? <span className="text-muted-foreground">—</span>,
                  hideBelow: "sm",
                },
                {
                  key: "limit",
                  header: "Credit limit",
                  align: "right",
                  cell: (c) =>
                    toCents(c.creditLimit) > 0 ? (
                      formatMoney(c.creditLimit)
                    ) : (
                      <span className="text-muted-foreground">Cash only</span>
                    ),
                  hideBelow: "lg",
                },
                {
                  key: "balance",
                  header: "Balance",
                  align: "right",
                  cell: (c) => <Balance value={c.currentBalance} />,
                },
                {
                  key: "status",
                  header: "Status",
                  cell: (c) => <StatusBadge status={c.isActive ? "ACTIVE" : "INACTIVE"} />,
                  hideBelow: "md",
                },
              ]}
            />
            <DataPagination pagination={customers.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      {canManage && (
        <CustomerFormDialog open={creating} onOpenChange={setCreating} branchId={branchId} />
      )}
    </>
  );
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="sm:w-44" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
