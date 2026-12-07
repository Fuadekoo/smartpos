"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BarList } from "@/components/data/bar-list";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatCard } from "@/components/data/stat-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type BranchRow,
  type CashierRow,
  type CategoryRow,
  type ExpenseReport,
  type ProductRow,
  type PurchaseReport,
  type RangeParams,
  reportsApi,
} from "@/lib/api/reports";
import {
  formatMoney,
  formatNumber,
  formatPercent,
  formatQuantity,
  paymentMethodLabel,
} from "@/lib/format";
import { ReportCard } from "./report-card";

const noData = <EmptyState title="Nothing in this period" description="Try a wider date range." />;

// ---------------------------------------------------------------------------
export function ProductsTab({ params }: { params: RangeParams }) {
  const [sortBy, setSortBy] = useState<"revenue" | "quantity" | "profit">("revenue");
  const q = useQuery({
    queryKey: ["reports", "products", params, sortBy],
    queryFn: () => reportsApi.products(params, sortBy),
    placeholderData: (prev) => prev,
  });
  const financial = q.data?.columns.includes("profit") ?? false;

  return (
    <ReportCard
      title="Sales by product"
      description="Top 100 products in the period"
      flush
      onExport={() =>
        reportsApi.exportCsv("/reports/sales-by-product", params, { sortBy, limit: 1000 })
      }
      action={
        <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
          <SelectTrigger size="sm" className="w-40" aria-label="Sort by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="revenue">By revenue</SelectItem>
            <SelectItem value="quantity">By quantity</SelectItem>
            {financial && <SelectItem value="profit">By profit</SelectItem>}
          </SelectContent>
        </Select>
      }
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <DataTable<ProductRow>
          inset
          caption="Sales by product"
          loading={q.isPending}
          rows={q.data?.rows}
          rowKey={(r) => r.productId}
          empty={noData}
          columns={[
            {
              key: "rank",
              header: "#",
              cell: (_r, i) => <span className="text-muted-foreground">{i + 1}</span>,
              hideBelow: "sm",
            },
            {
              key: "name",
              header: "Product",
              cell: (r) => (
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.name}</p>
                  <p className="font-mono text-xs text-muted-foreground">{r.sku}</p>
                </div>
              ),
            },
            {
              key: "category",
              header: "Category",
              cell: (r) => r.category ?? "—",
              hideBelow: "lg",
            },
            {
              key: "qty",
              header: "Qty sold",
              align: "right",
              cell: (r) => formatQuantity(r.quantity),
            },
            {
              key: "tx",
              header: "Sales",
              align: "right",
              cell: (r) => formatNumber(r.transactions),
              hideBelow: "md",
            },
            {
              key: "revenue",
              header: "Revenue",
              align: "right",
              cell: (r) => formatMoney(r.revenue),
            },
            ...(financial
              ? [
                  {
                    key: "profit",
                    header: "Profit",
                    align: "right" as const,
                    cell: (r: ProductRow) => formatMoney(r.profit),
                    hideBelow: "md" as const,
                  },
                  {
                    key: "margin",
                    header: "Margin",
                    align: "right" as const,
                    cell: (r: ProductRow) => formatPercent(r.marginPercent),
                    hideBelow: "lg" as const,
                  },
                ]
              : []),
          ]}
        />
      )}
    </ReportCard>
  );
}

// ---------------------------------------------------------------------------
export function CategoriesTab({ params }: { params: RangeParams }) {
  const q = useQuery({
    queryKey: ["reports", "categories", params],
    queryFn: () => reportsApi.categories(params),
  });
  const financial = q.data?.columns.includes("profit") ?? false;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <ReportCard title="Revenue share" description="Top categories">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data && q.data.rows.length > 0 ? (
          <BarList
            items={q.data.rows.slice(0, 8).map((r) => ({
              key: r.categoryId ?? r.category,
              label: r.category,
              value: Number(r.revenue),
              display: formatPercent(r.sharePercent, 0),
            }))}
          />
        ) : q.isPending ? null : (
          noData
        )}
      </ReportCard>
      <div className="lg:col-span-2">
        <ReportCard
          title="Sales by category"
          flush
          onExport={() => reportsApi.exportCsv("/reports/sales-by-category", params)}
        >
          <DataTable<CategoryRow>
            inset
            caption="Sales by category"
            loading={q.isPending}
            rows={q.data?.rows}
            rowKey={(r) => r.categoryId ?? r.category}
            empty={noData}
            columns={[
              {
                key: "category",
                header: "Category",
                cell: (r) => (
                  <div>
                    <p className="font-medium">{r.category}</p>
                    {r.parent && <p className="text-xs text-muted-foreground">in {r.parent}</p>}
                  </div>
                ),
              },
              {
                key: "products",
                header: "Products",
                align: "right",
                cell: (r) => formatNumber(r.products),
                hideBelow: "md",
              },
              {
                key: "qty",
                header: "Qty",
                align: "right",
                cell: (r) => formatQuantity(r.quantity),
                hideBelow: "sm",
              },
              {
                key: "revenue",
                header: "Revenue",
                align: "right",
                cell: (r) => formatMoney(r.revenue),
              },
              {
                key: "share",
                header: "Share",
                align: "right",
                cell: (r) => formatPercent(r.sharePercent),
                hideBelow: "sm",
              },
              ...(financial
                ? [
                    {
                      key: "margin",
                      header: "Margin",
                      align: "right" as const,
                      cell: (r: CategoryRow) => formatPercent(r.marginPercent),
                      hideBelow: "lg" as const,
                    },
                  ]
                : []),
            ]}
          />
        </ReportCard>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function CashiersTab({ params }: { params: RangeParams }) {
  const q = useQuery({
    queryKey: ["reports", "cashiers", params],
    queryFn: () => reportsApi.cashiers(params),
  });
  return (
    <ReportCard
      title="Sales by cashier"
      description="Performance, discounts given and returns handled"
      flush
      onExport={() => reportsApi.exportCsv("/reports/sales-by-cashier", params)}
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <DataTable<CashierRow>
          inset
          caption="Sales by cashier"
          loading={q.isPending}
          rows={q.data?.rows}
          rowKey={(r) => r.userId}
          empty={noData}
          columns={[
            {
              key: "cashier",
              header: "Cashier",
              cell: (r) => <span className="font-medium">{r.cashier}</span>,
            },
            {
              key: "tx",
              header: "Sales",
              align: "right",
              cell: (r) => formatNumber(r.transactions),
            },
            {
              key: "gross",
              header: "Gross sales",
              align: "right",
              cell: (r) => formatMoney(r.grossSales),
              hideBelow: "md",
            },
            {
              key: "net",
              header: "Net revenue",
              align: "right",
              cell: (r) => formatMoney(r.netRevenue),
            },
            {
              key: "basket",
              header: "Avg basket",
              align: "right",
              cell: (r) => formatMoney(r.averageBasket),
              hideBelow: "lg",
            },
            {
              key: "discounts",
              header: "Discounts",
              align: "right",
              cell: (r) => formatMoney(r.discounts),
              hideBelow: "lg",
            },
            {
              key: "returns",
              header: "Returns",
              align: "right",
              cell: (r) => `${formatNumber(r.returnsCount)} · ${formatMoney(r.returnsValue)}`,
              hideBelow: "md",
            },
            {
              key: "cancelled",
              header: "Cancelled",
              align: "right",
              cell: (r) => formatNumber(r.cancelledCount),
              hideBelow: "sm",
            },
          ]}
        />
      )}
    </ReportCard>
  );
}

// ---------------------------------------------------------------------------
export function BranchesTab({ params }: { params: RangeParams }) {
  const q = useQuery({
    queryKey: ["reports", "branches", params],
    queryFn: () => reportsApi.branches(params),
  });
  const financial = q.data?.columns.includes("grossProfit") ?? false;
  return (
    <ReportCard
      title="Sales by branch"
      description={
        params.branchId
          ? "Switch the sidebar to “All branches” to compare branches."
          : "All branches you can access"
      }
      flush
      onExport={() => reportsApi.exportCsv("/reports/sales-by-branch", params)}
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <DataTable<BranchRow>
          inset
          caption="Sales by branch"
          loading={q.isPending}
          rows={q.data?.rows}
          rowKey={(r) => r.branchId}
          empty={noData}
          columns={[
            {
              key: "branch",
              header: "Branch",
              cell: (r) => <span className="font-medium">{r.branch}</span>,
            },
            {
              key: "tx",
              header: "Sales",
              align: "right",
              cell: (r) => formatNumber(r.transactions),
            },
            {
              key: "gross",
              header: "Gross sales",
              align: "right",
              cell: (r) => formatMoney(r.grossSales),
              hideBelow: "md",
            },
            {
              key: "returns",
              header: "Returns",
              align: "right",
              cell: (r) => formatMoney(r.returns),
              hideBelow: "lg",
            },
            {
              key: "net",
              header: "Net revenue",
              align: "right",
              cell: (r) => formatMoney(r.netRevenue),
            },
            ...(financial
              ? [
                  {
                    key: "profit",
                    header: "Gross profit",
                    align: "right" as const,
                    cell: (r: BranchRow) => formatMoney(r.grossProfit),
                    hideBelow: "sm" as const,
                  },
                  {
                    key: "margin",
                    header: "Margin",
                    align: "right" as const,
                    cell: (r: BranchRow) => formatPercent(r.grossMarginPercent),
                    hideBelow: "md" as const,
                  },
                ]
              : []),
          ]}
        />
      )}
    </ReportCard>
  );
}

// ---------------------------------------------------------------------------
export function PaymentsTab({ params }: { params: RangeParams }) {
  const q = useQuery({
    queryKey: ["reports", "payments", params],
    queryFn: () => reportsApi.payments(params),
  });
  type Row = NonNullable<typeof q.data>["methods"][number];
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <ReportCard
        title="Share of takings"
        description={q.data ? `Total ${formatMoney(q.data.total)}` : undefined}
      >
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data && q.data.methods.length > 0 ? (
          <BarList
            items={q.data.methods.map((m) => ({
              key: m.method,
              label: paymentMethodLabel(m.method),
              value: Number(m.net),
              display: formatPercent(m.sharePercent, 0),
            }))}
          />
        ) : q.isPending ? null : (
          noData
        )}
      </ReportCard>
      <div className="lg:col-span-2">
        <ReportCard
          title="Payment methods"
          description="Received, refunded and net per method"
          flush
        >
          <DataTable<Row>
            inset
            caption="Payment methods"
            loading={q.isPending}
            rows={q.data?.methods}
            rowKey={(r) => r.method}
            empty={noData}
            columns={[
              {
                key: "method",
                header: "Method",
                cell: (r) => <span className="font-medium">{paymentMethodLabel(r.method)}</span>,
              },
              {
                key: "count",
                header: "Payments",
                align: "right",
                cell: (r) => formatNumber(r.count),
                hideBelow: "sm",
              },
              {
                key: "received",
                header: "Received",
                align: "right",
                cell: (r) => formatMoney(r.received),
                hideBelow: "md",
              },
              {
                key: "refunded",
                header: "Refunded",
                align: "right",
                cell: (r) => formatMoney(r.refunded),
                hideBelow: "md",
              },
              {
                key: "net",
                header: "Net",
                align: "right",
                cell: (r) => formatMoney(r.net),
                footer: q.data && formatMoney(q.data.total),
              },
            ]}
          />
        </ReportCard>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function ExpensesTab({ params }: { params: RangeParams }) {
  const q = useQuery({
    queryKey: ["reports", "expenses", params],
    queryFn: () => reportsApi.expenses(params),
  });
  type Row = ExpenseReport["rows"][number];
  const t = q.data?.totals;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Total spent"
          loading={q.isPending}
          value={formatMoney(t?.amount)}
          hint={t && `${formatNumber(t.count)} expenses`}
        />
        <StatCard
          label="Excluding tax"
          loading={q.isPending}
          value={formatMoney(t?.netOfTax)}
          hint="Counted as operating expenses"
        />
        <StatCard label="Tax paid" loading={q.isPending} value={formatMoney(t?.tax)} />
      </div>
      <ReportCard
        title="Expenses by category"
        flush
        onExport={() => reportsApi.exportCsv("/reports/expenses", params)}
      >
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <DataTable<Row>
            inset
            caption="Expenses by category"
            loading={q.isPending}
            rows={q.data?.rows}
            rowKey={(r) => r.categoryId}
            empty={noData}
            columns={[
              {
                key: "category",
                header: "Category",
                cell: (r) => <span className="font-medium">{r.category}</span>,
              },
              {
                key: "count",
                header: "Count",
                align: "right",
                cell: (r) => formatNumber(r.count),
                hideBelow: "sm",
              },
              {
                key: "amount",
                header: "Amount",
                align: "right",
                cell: (r) => formatMoney(r.amount),
              },
              {
                key: "tax",
                header: "Tax",
                align: "right",
                cell: (r) => formatMoney(r.tax),
                hideBelow: "md",
              },
              {
                key: "net",
                header: "Excl. tax",
                align: "right",
                cell: (r) => formatMoney(r.netOfTax),
                hideBelow: "md",
              },
              {
                key: "share",
                header: "Share",
                align: "right",
                cell: (r) => formatPercent(r.sharePercent),
                hideBelow: "sm",
              },
            ]}
          />
        )}
      </ReportCard>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function PurchasesTab({ params }: { params: RangeParams }) {
  const q = useQuery({
    queryKey: ["reports", "purchases", params],
    queryFn: () => reportsApi.purchases(params),
  });
  type Row = PurchaseReport["rows"][number];
  const t = q.data?.totals;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Goods received"
          loading={q.isPending}
          value={formatMoney(t?.receivedValue)}
          hint={t && `${formatNumber(t.receipts)} receipts`}
        />
        <StatCard
          label="Returned to suppliers"
          loading={q.isPending}
          value={formatMoney(t?.returnedValue)}
        />
        <StatCard
          label="Net purchases"
          loading={q.isPending}
          value={formatMoney(t?.netPurchases)}
        />
        <StatCard
          label="Owed to suppliers"
          loading={q.isPending}
          value={formatMoney(t?.outstandingPayables)}
          hint={t && `${formatNumber(t.suppliersOwed)} suppliers, all time`}
        />
      </div>
      <ReportCard
        title="Purchases by supplier"
        flush
        onExport={() => reportsApi.exportCsv("/reports/purchases", params)}
      >
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <DataTable<Row>
            inset
            caption="Purchases by supplier"
            loading={q.isPending}
            rows={q.data?.rows}
            rowKey={(r) => r.supplierId}
            empty={noData}
            columns={[
              {
                key: "supplier",
                header: "Supplier",
                cell: (r) => <span className="font-medium">{r.supplier}</span>,
              },
              {
                key: "receipts",
                header: "Receipts",
                align: "right",
                cell: (r) => formatNumber(r.receipts),
              },
              {
                key: "value",
                header: "Value received",
                align: "right",
                cell: (r) => formatMoney(r.value),
              },
            ]}
          />
        )}
      </ReportCard>
    </div>
  );
}
