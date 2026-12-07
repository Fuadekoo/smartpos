"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Ban, Printer, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { ReceiptDialog } from "@/components/pos/receipt-dialog";
import { CancelSaleDialog } from "@/components/sales/cancel-sale-dialog";
import { returnable, ReturnDialog } from "@/components/sales/return-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { Sale, SaleLine } from "@/lib/api/pos";
import { salesApi } from "@/lib/api/sales";
import { formatDateTime, formatMoney, formatQuantity, paymentMethodLabel } from "@/lib/format";

export function SaleDetail() {
  const id = useSearchParams().get("id") ?? "";
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const sale = useQuery({
    queryKey: ["sale", id],
    queryFn: () => salesApi.get(id),
    enabled: Boolean(id),
  });
  const returns = useQuery({
    queryKey: ["returns", { saleId: id }],
    queryFn: () => salesApi.returns({ saleId: id }),
    enabled: Boolean(id),
  });

  if (!id) return <EmptyState title="No sale selected" action={<BackLink />} />;
  if (sale.isError) return <QueryError error={sale.error} onRetry={() => void sale.refetch()} />;
  if (sale.isPending) return <DetailSkeleton />;

  const s = sale.data;
  const canReturnAny =
    (s.status === "COMPLETED" || s.status === "PARTIALLY_RETURNED") &&
    s.items.some((i) => returnable(i) > 0);
  const canCancel = s.status === "COMPLETED";

  return (
    <>
      <PageHeader
        title={`Sale ${s.receiptNumber ?? s.invoiceNumber ?? ""}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {formatDateTime(s.completedAt ?? s.createdAt)} · {s.branch.name} · by {s.cashier.name}
            <StatusBadge status={s.status} />
            <StatusBadge status={s.paymentStatus} />
          </span>
        }
        actions={
          <>
            <BackLink />
            <Button variant="outline" onClick={() => setReceiptOpen(true)}>
              <Printer /> Receipt
            </Button>
            {canReturnAny && (
              <Button variant="outline" onClick={() => setReturnOpen(true)}>
                <RotateCcw /> Return items
              </Button>
            )}
            {canCancel && (
              <Button variant="destructive" onClick={() => setCancelOpen(true)}>
                <Ban /> Cancel sale
              </Button>
            )}
          </>
        }
      />

      {s.status === "CANCELLED" && s.cancelReason && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="text-sm">
            <span className="font-medium text-destructive">Cancelled</span>
            {s.cancelledAt && ` on ${formatDateTime(s.cancelledAt)}`}: {s.cancelReason}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="gap-0 pb-0 lg:col-span-2">
          <CardHeader className="pb-4">
            <CardTitle>Items</CardTitle>
            <CardDescription>
              {s.customer ? `Sold to ${s.customer.name} (${s.customer.code})` : "Walk-in customer"}
            </CardDescription>
          </CardHeader>
          <DataTable<SaleLine>
            inset
            caption="Sale items"
            rows={s.items}
            rowKey={(i) => i.id}
            columns={[
              {
                key: "item",
                header: "Item",
                cell: (i) => (
                  <div>
                    <p className="font-medium">
                      {i.productName}
                      {i.packaging && (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          — {i.packaging.name} ×{formatQuantity(i.packaging.factor)}
                        </span>
                      )}
                    </p>
                    <p className="font-mono text-xs text-muted-foreground">{i.sku}</p>
                  </div>
                ),
              },
              {
                key: "qty",
                header: "Qty",
                align: "right",
                // Base units; package lines also show packages ("1 × Crate").
                cell: (i) =>
                  i.packaging ? (
                    <span>
                      {formatQuantity(i.packageQuantity ?? "0")} × {i.packaging.name}
                      <span className="block text-xs text-muted-foreground">
                        = {formatQuantity(i.quantity)}
                      </span>
                    </span>
                  ) : (
                    formatQuantity(i.quantity)
                  ),
              },
              {
                key: "returned",
                header: "Returned",
                align: "right",
                cell: (i) =>
                  Number(i.returnedQuantity) > 0 ? formatQuantity(i.returnedQuantity) : "—",
                hideBelow: "sm",
              },
              {
                key: "price",
                header: "Price",
                align: "right",
                cell: (i) =>
                  i.packaging && i.packagePrice ? (
                    <span>
                      {formatMoney(i.packagePrice)}
                      <span className="block text-xs text-muted-foreground">
                        per {i.packaging.name}
                      </span>
                    </span>
                  ) : (
                    formatMoney(i.unitPrice)
                  ),
                hideBelow: "md",
              },
              {
                key: "discount",
                header: "Discount",
                align: "right",
                cell: (i) =>
                  Number(i.discountAmount) > 0 ? `-${formatMoney(i.discountAmount)}` : "—",
                hideBelow: "lg",
              },
              {
                key: "total",
                header: "Total",
                align: "right",
                cell: (i) => <span className="font-medium">{formatMoney(i.lineTotal)}</span>,
              },
            ]}
          />
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Totals</CardTitle>
            </CardHeader>
            <CardContent>
              <Totals sale={s} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Payments</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {s.payments.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <div>
                      <p className="font-medium">
                        {p.direction === "REFUND" ? "Refund · " : ""}
                        {paymentMethodLabel(p.method)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateTime(p.paidAt)}
                        {p.reference && ` · ${p.reference}`}
                      </p>
                    </div>
                    <span
                      className={
                        p.direction === "REFUND" ? "text-destructive tabular-nums" : "tabular-nums"
                      }
                    >
                      {p.direction === "REFUND" ? "-" : ""}
                      {formatMoney(p.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>

      {returns.data && returns.data.items.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Returns</CardTitle>
            <CardDescription>Items brought back from this sale</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {returns.data.items.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div>
                    <p className="font-medium">
                      {r.returnNumber}{" "}
                      <span className="font-normal text-muted-foreground">
                        · {formatDateTime(r.createdAt)}
                      </span>
                    </p>
                    <p className="text-muted-foreground">
                      {r.items
                        .map((i) => `${formatQuantity(i.quantity)} × ${i.productName}`)
                        .join(", ")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      “{r.reason}” · by {r.processedBy.name}
                      {r.authorizedBy && `, approved by ${r.authorizedBy.name}`}
                    </p>
                  </div>
                  <span className="tabular-nums">
                    -{formatMoney(r.totals.totalRefund)} · {paymentMethodLabel(r.refundMethod)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <ReceiptDialog
        saleId={receiptOpen ? s.id : null}
        onClose={() => setReceiptOpen(false)}
        title="Receipt"
      />
      {canReturnAny && <ReturnDialog sale={s} open={returnOpen} onOpenChange={setReturnOpen} />}
      {canCancel && <CancelSaleDialog sale={s} open={cancelOpen} onOpenChange={setCancelOpen} />}
    </>
  );
}

function Totals({ sale }: { sale: Sale }) {
  const t = sale.totals;
  const rows: Array<[string, string, boolean?]> = [
    ["Subtotal", formatMoney(t.subtotal)],
    ...(Number(t.discountTotal) > 0
      ? [["Discounts", `-${formatMoney(t.discountTotal)}`] as [string, string]]
      : []),
    ["VAT", formatMoney(t.taxTotal)],
    ["Total", formatMoney(t.grandTotal), true],
    ["Paid", formatMoney(t.amountPaid)],
    ...(Number(t.changeDue) > 0
      ? [["Change given", formatMoney(t.changeDue)] as [string, string]]
      : []),
    ...(Number(t.amountDue) > 0
      ? [["Still owed", formatMoney(t.amountDue), true] as [string, string, boolean]]
      : []),
    ...(Number(t.refundedAmount) > 0
      ? [["Refunded", `-${formatMoney(t.refundedAmount)}`] as [string, string]]
      : []),
  ];
  return (
    <dl className="space-y-2 text-sm">
      {rows.map(([label, value, strong]) => (
        <div
          key={label}
          className={
            strong ? "flex justify-between border-t pt-2 font-semibold" : "flex justify-between"
          }
        >
          <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function BackLink() {
  return (
    <Button asChild variant="ghost">
      <Link href="/sales">
        <ArrowLeft /> All sales
      </Link>
    </Button>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-72" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-80 lg:col-span-2" />
        <Skeleton className="h-80" />
      </div>
    </div>
  );
}
