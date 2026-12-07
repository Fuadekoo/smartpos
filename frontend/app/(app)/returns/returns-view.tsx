"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useUrlState } from "@/hooks/use-url-state";
import { type SaleReturn, salesApi } from "@/lib/api/sales";
import { businessDayBounds, businessToday, presetRange } from "@/lib/dates";
import { formatDateTime, formatMoney, formatQuantity, paymentMethodLabel } from "@/lib/format";

export function ReturnsView() {
  const url = useUrlState();
  const { branchId } = useActiveBranch();
  const [selected, setSelected] = useState<SaleReturn | null>(null);

  const fallback = presetRange("last30", businessToday());
  const range = { from: url.get("from") ?? fallback.from, to: url.get("to") ?? fallback.to };
  const search = url.get("q") ?? "";
  const query = {
    page: url.page,
    search: search || undefined,
    branchId,
    ...businessDayBounds(range),
  };

  const returns = useQuery({
    queryKey: ["returns", query],
    queryFn: () => salesApi.returns(query),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Returns"
        description="Goods brought back by customers and the refunds paid. Start a return from the sale."
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="Return number"
          label="Search returns"
        />
        <DateRangePicker
          value={range}
          onChange={(r) => url.set({ from: r.from, to: r.to })}
          className="sm:w-60"
        />
      </div>

      <Card className="gap-0 py-0">
        {returns.isError ? (
          <QueryError error={returns.error} onRetry={() => void returns.refetch()} />
        ) : (
          <>
            <DataTable<SaleReturn>
              inset
              caption="Returns"
              loading={returns.isPending}
              rows={returns.data?.items}
              rowKey={(r) => r.id}
              onRowClick={setSelected}
              empty={<EmptyState title="No returns in this period" />}
              columns={[
                {
                  key: "number",
                  header: "Return",
                  cell: (r) => <span className="font-mono text-xs">{r.returnNumber}</span>,
                },
                { key: "date", header: "Date", cell: (r) => formatDateTime(r.createdAt) },
                {
                  key: "sale",
                  header: "Sale",
                  cell: (r) => (
                    <span className="font-mono text-xs">
                      {r.sale.receiptNumber ?? r.sale.invoiceNumber}
                    </span>
                  ),
                  hideBelow: "md",
                },
                {
                  key: "items",
                  header: "Items",
                  cell: (r) => r.items.map((i) => i.productName).join(", "),
                  className: "max-w-64 truncate",
                  hideBelow: "lg",
                },
                {
                  key: "method",
                  header: "Refund by",
                  cell: (r) => paymentMethodLabel(r.refundMethod),
                  hideBelow: "sm",
                },
                {
                  key: "total",
                  header: "Refund",
                  align: "right",
                  cell: (r) => (
                    <span className="font-medium">{formatMoney(r.totals.totalRefund)}</span>
                  ),
                },
              ]}
            />
            <DataPagination pagination={returns.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>Return {selected.returnNumber}</SheetTitle>
                <SheetDescription>
                  {formatDateTime(selected.createdAt)} · {selected.branch.name}
                </SheetDescription>
              </SheetHeader>
              <div className="space-y-5 px-4 text-sm">
                <section className="space-y-2">
                  <h3 className="font-medium">Items</h3>
                  <ul className="divide-y rounded-lg border">
                    {selected.items.map((i) => (
                      <li key={i.id} className="flex items-start justify-between gap-3 p-3">
                        <div>
                          <p className="font-medium">{i.productName}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatQuantity(i.quantity)} × {formatMoney(i.unitPrice)}
                          </p>
                          <div className="mt-1 flex gap-1">
                            <StatusBadge
                              status={i.condition === "RESELLABLE" ? "ACTIVE" : "CANCELLED"}
                              label={
                                i.restocked
                                  ? "Restocked"
                                  : i.condition === "EXPIRED"
                                    ? "Expired"
                                    : "Damaged"
                              }
                            />
                          </div>
                        </div>
                        <span className="tabular-nums">{formatMoney(i.lineTotal)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
                <dl className="space-y-1.5">
                  <Row label="Reason" value={selected.reason} />
                  <Row label="Refund method" value={paymentMethodLabel(selected.refundMethod)} />
                  {selected.payouts.map((p, n) =>
                    p.reference ? <Row key={n} label="Reference" value={p.reference} /> : null,
                  )}
                  <Row label="Processed by" value={selected.processedBy.name} />
                  {selected.authorizedBy && (
                    <Row label="Approved by" value={selected.authorizedBy.name} />
                  )}
                  {selected.customer && <Row label="Customer" value={selected.customer.name} />}
                  <Row label="VAT refunded" value={formatMoney(selected.totals.taxTotal)} />
                  <Row
                    label="Total refund"
                    value={formatMoney(selected.totals.totalRefund)}
                    strong
                  />
                </dl>
              </div>
              <SheetFooter>
                <Button asChild variant="outline">
                  <Link href={`/sales/view/?id=${selected.sale.id}`}>
                    <ExternalLink /> Open original sale
                  </Link>
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={
        strong
          ? "flex justify-between gap-3 border-t pt-2 font-semibold"
          : "flex justify-between gap-3"
      }
    >
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}
