"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Ban, Eye, MoreHorizontal, Pencil, Plus, Receipt, Tags, Wallet } from "lucide-react";
import { useState } from "react";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatCard } from "@/components/data/stat-card";
import { StatusBadge } from "@/components/data/status-badge";
import { ExpenseCategoriesSheet } from "@/components/expenses/expense-categories-sheet";
import { ExpenseDetailsSheet } from "@/components/expenses/expense-details-sheet";
import { ExpenseFormDialog } from "@/components/expenses/expense-form-dialog";
import { VoidExpenseDialog } from "@/components/expenses/void-expense-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useUrlState } from "@/hooks/use-url-state";
import {
  EXPENSE_METHODS,
  type Expense,
  type ExpenseMethod,
  expensesApi,
  type ExpensesQuery,
} from "@/lib/api/expenses";
import { businessToday, presetRange } from "@/lib/dates";
import { formatBusinessDate, formatMoney, formatNumber, paymentMethodLabel } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";

export function ExpensesView() {
  const url = useUrlState();
  const { branchId, branch } = useActiveBranch();
  const permissions = useAuthStore((s) => s.permissions);
  const canManage = permissions.has("expenses:manage");
  const canVoid = permissions.has("expenses:void");

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [voiding, setVoiding] = useState<Expense | null>(null);
  const [viewing, setViewing] = useState<Expense | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const fallback = presetRange("thisMonth", businessToday());
  const range = { from: url.get("from") ?? fallback.from, to: url.get("to") ?? fallback.to };
  const search = url.get("q") ?? "";
  const categoryId = url.get("category") ?? "all";
  const method = url.get("method") ?? "all";
  const showVoided = url.get("voided") === "1";

  const categories = useQuery({
    queryKey: ["expense-categories"],
    queryFn: () => expensesApi.categories(),
    staleTime: 60_000,
  });

  const query: ExpensesQuery = {
    page: url.page,
    search: search || undefined,
    branchId,
    categoryId: categoryId === "all" ? undefined : categoryId,
    paymentMethod: method === "all" ? undefined : (method as ExpenseMethod),
    from: range.from,
    to: range.to,
    includeVoided: showVoided || undefined,
  };
  const expenses = useQuery({
    queryKey: ["expenses", "list", query],
    queryFn: () => expensesApi.list(query),
    placeholderData: keepPreviousData,
  });
  const data = expenses.data;

  return (
    <>
      <PageHeader
        title="Expenses"
        description={`Running costs paid${branch ? ` at ${branch.name}` : " across all branches"}.`}
        actions={
          <>
            <Button variant="outline" onClick={() => setCategoriesOpen(true)}>
              <Tags /> Categories
            </Button>
            {canManage && (
              <Button onClick={() => setCreating(true)}>
                <Plus /> Record expense
              </Button>
            )}
          </>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="Number, description or payee"
          label="Search expenses"
        />
        <DateRangePicker
          value={range}
          onChange={(r) => url.set({ from: r.from, to: r.to })}
          className="sm:w-60"
        />
        <Select
          value={categoryId}
          onValueChange={(v) => url.set({ category: v === "all" ? null : v })}
        >
          <SelectTrigger className="sm:w-48" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {(categories.data ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
                {!c.isActive && " (inactive)"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={method} onValueChange={(v) => url.set({ method: v === "all" ? null : v })}>
          <SelectTrigger className="sm:w-44" aria-label="Payment method">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any payment method</SelectItem>
            {EXPENSE_METHODS.map((m) => (
              <SelectItem key={m} value={m}>
                {paymentMethodLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={showVoided ? "with" : "without"}
          onValueChange={(v) => url.set({ voided: v === "with" ? "1" : null })}
        >
          <SelectTrigger className="sm:w-40" aria-label="Voided expenses">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="without">Hide voided</SelectItem>
            <SelectItem value="with">Include voided</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Total spent"
          icon={Wallet}
          loading={expenses.isPending}
          value={formatMoney(data?.summary.totalAmount)}
          hint={
            showVoided
              ? "Includes voided expenses — hide them for the real total"
              : `${formatBusinessDate(range.from, "short")} – ${formatBusinessDate(range.to)}`
          }
        />
        <StatCard
          label="Tax included"
          icon={Receipt}
          loading={expenses.isPending}
          value={formatMoney(data?.summary.totalTax)}
          hint="Recoverable VAT on receipts"
        />
        <StatCard
          label="Expenses"
          icon={Tags}
          loading={expenses.isPending}
          value={formatNumber(data?.pagination.total)}
          hint="Matching the filters"
        />
      </div>

      <Card className="gap-0 py-0">
        {expenses.isError ? (
          <QueryError error={expenses.error} onRetry={() => void expenses.refetch()} />
        ) : (
          <>
            <DataTable<Expense>
              inset
              caption="Expenses"
              loading={expenses.isPending}
              rows={data?.items}
              rowKey={(e) => e.id}
              onRowClick={setViewing}
              empty={
                <EmptyState
                  icon={<Wallet />}
                  title="No expenses found"
                  description="Try a different date range, category or search."
                  action={
                    canManage && (
                      <Button size="sm" onClick={() => setCreating(true)}>
                        <Plus /> Record expense
                      </Button>
                    )
                  }
                />
              }
              columns={[
                {
                  key: "date",
                  header: "Date",
                  cell: (e) => (
                    <div>
                      <p className="whitespace-nowrap">{formatBusinessDate(e.expenseDate)}</p>
                      <p className="font-mono text-xs text-muted-foreground">{e.expenseNumber}</p>
                    </div>
                  ),
                },
                {
                  key: "description",
                  header: "Description",
                  cell: (e) => (
                    <div className="max-w-xs min-w-0">
                      <p className={cn("truncate", e.isVoided && "line-through")}>
                        {e.description}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {e.category.name}
                        {e.payee && ` · ${e.payee}`}
                      </p>
                    </div>
                  ),
                },
                {
                  key: "method",
                  header: "Paid by",
                  cell: (e) => (
                    <div>
                      <p>{paymentMethodLabel(e.paymentMethod)}</p>
                      {e.reference && (
                        <p className="text-xs text-muted-foreground">{e.reference}</p>
                      )}
                    </div>
                  ),
                  hideBelow: "md",
                },
                {
                  key: "branch",
                  header: "Branch",
                  cell: (e) => e.branch.code,
                  hideBelow: "lg",
                },
                {
                  key: "by",
                  header: "Recorded by",
                  cell: (e) => e.createdBy.name,
                  hideBelow: "lg",
                },
                {
                  key: "amount",
                  header: "Amount",
                  align: "right",
                  cell: (e) =>
                    e.isVoided ? (
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-muted-foreground line-through">
                          {formatMoney(e.amount)}
                        </span>
                        <StatusBadge status="VOIDED" />
                      </div>
                    ) : (
                      <span className="font-medium">{formatMoney(e.amount)}</span>
                    ),
                },
                {
                  key: "actions",
                  header: <span className="sr-only">Actions</span>,
                  align: "right",
                  className: "w-12",
                  cell: (e) => (
                    // Keep the menu from also opening the details sheet.
                    <div
                      onClick={(ev) => ev.stopPropagation()}
                      onKeyDown={(ev) => ev.stopPropagation()}
                    >
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${e.expenseNumber}`}
                          >
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setViewing(e)}>
                            <Eye /> View
                          </DropdownMenuItem>
                          {canManage && !e.isVoided && (
                            <DropdownMenuItem onClick={() => setEditing(e)}>
                              <Pencil /> Edit
                            </DropdownMenuItem>
                          )}
                          {canVoid && !e.isVoided && (
                            <DropdownMenuItem variant="destructive" onClick={() => setVoiding(e)}>
                              <Ban /> Void
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  ),
                },
              ]}
            />
            <DataPagination pagination={data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      <ExpenseDetailsSheet
        expense={viewing}
        onOpenChange={(o) => !o && setViewing(null)}
        onEdit={canManage ? setEditing : undefined}
        onVoid={canVoid ? setVoiding : undefined}
      />
      {canManage && (
        <>
          <ExpenseFormDialog open={creating} onOpenChange={setCreating} />
          <ExpenseFormDialog
            key={editing?.id ?? "none"}
            expense={editing ?? undefined}
            open={editing !== null}
            onOpenChange={(o) => !o && setEditing(null)}
            onSaved={(saved) => setViewing((v) => (v?.id === saved.id ? saved : v))}
          />
        </>
      )}
      {canVoid && (
        <VoidExpenseDialog
          expense={voiding}
          onOpenChange={(o) => !o && setVoiding(null)}
          onVoided={(voided) => setViewing((v) => (v?.id === voided.id ? voided : v))}
        />
      )}
      <ExpenseCategoriesSheet
        open={categoriesOpen}
        onOpenChange={setCategoriesOpen}
        canManage={canManage}
      />
    </>
  );
}
