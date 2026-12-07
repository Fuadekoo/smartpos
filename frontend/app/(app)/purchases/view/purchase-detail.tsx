"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Ban,
  CheckCheck,
  CircleSlash,
  HandCoins,
  PackageCheck,
  Pencil,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { useState } from "react";
import { toast } from "sonner";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { PurchaseReasonDialog } from "@/components/purchasing/purchase-reason-dialog";
import {
  PurchaseReturnDialog,
  returnableQuantity,
} from "@/components/purchasing/purchase-return-dialog";
import { formatLineQuantity } from "@/components/purchasing/line-quantity";
import { ReceiveGoodsDialog } from "@/components/purchasing/receive-goods-dialog";
import { SupplierPaymentDialog } from "@/components/purchasing/supplier-payment-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/client";
import { type Purchase, type PurchaseLine, purchasesApi } from "@/lib/api/purchasing";
import {
  formatBusinessDate,
  formatDateTime,
  formatMoney,
  formatPercent,
  formatQuantity,
  paymentMethodLabel,
} from "@/lib/format";
import { fromCents, toCents } from "@/lib/money";
import { useAuthStore } from "@/stores/auth-store";

/** What can still be paid on an order (mirrors the API's overpayment rule). */
function payableCents(p: Purchase): number {
  const finished = p.status === "RECEIVED" || p.status === "CLOSED";
  const t = p.totals;
  return (
    toCents(finished ? t.receivedTotal : t.grandTotal) -
    toCents(t.returnedTotal) -
    toCents(t.amountPaid)
  );
}

export function PurchaseDetail() {
  const id = useSearchParams().get("id") ?? "";
  const queryClient = useQueryClient();
  const permissions = useAuthStore((s) => s.permissions);
  const [dialog, setDialog] = useState<
    "approve" | "cancel" | "close" | "receive" | "return" | "pay" | null
  >(null);

  const purchase = useQuery({
    queryKey: ["purchase", id],
    queryFn: () => purchasesApi.get(id),
    enabled: Boolean(id),
  });

  const approve = useMutation({
    mutationFn: () => purchasesApi.approve(id),
    onSuccess: (updated) => {
      queryClient.setQueryData(["purchase", id], updated);
      void queryClient.invalidateQueries({ queryKey: ["purchases"] });
      toast.success(`${updated.purchaseNumber} approved`, {
        description: "It's now an order you can receive goods against.",
      });
      setDialog(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDialog(null);
    },
  });

  if (!id) return <EmptyState title="No purchase order selected" action={<BackLink />} />;
  if (purchase.isError)
    return <QueryError error={purchase.error} onRetry={() => void purchase.refetch()} />;
  if (purchase.isPending) return <DetailSkeleton />;

  const p = purchase.data;
  const t = p.totals;
  const payable = payableCents(p);
  const canReturnAny = p.items.some((i) => returnableQuantity(i) > 0);
  const can = {
    edit: p.status === "DRAFT" && permissions.has("purchases:create"),
    approve: p.status === "DRAFT" && permissions.has("purchases:approve"),
    cancel:
      (p.status === "DRAFT" || p.status === "ORDERED") &&
      toCents(t.amountPaid) === 0 &&
      permissions.has("purchases:approve"),
    close: p.status === "PARTIALLY_RECEIVED" && permissions.has("purchases:approve"),
    receive:
      (p.status === "ORDERED" || p.status === "PARTIALLY_RECEIVED") &&
      permissions.has("purchases:receive"),
    return:
      ["PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"].includes(p.status) &&
      canReturnAny &&
      permissions.has("purchases:return"),
    pay:
      !["DRAFT", "CANCELLED"].includes(p.status) &&
      payable > 0 &&
      permissions.has("supplier_payments:manage"),
  };
  const ordered = p.items.reduce((s, i) => s + Number(i.quantityOrdered), 0);
  const received = p.items.reduce((s, i) => s + Number(i.quantityReceived), 0);
  const progress = ordered > 0 ? Math.min(100, Math.round((received / ordered) * 100)) : 0;
  const showReceiving = !["DRAFT", "CANCELLED"].includes(p.status);

  return (
    <>
      <PageHeader
        title={`Purchase ${p.purchaseNumber}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {formatDateTime(p.orderDate)} · {p.branch.name}
            <StatusBadge status={p.status} />
            {showReceiving && (
              <StatusBadge
                status={p.paymentStatus}
                label={p.paymentStatus === "PENDING" ? "Unpaid" : undefined}
              />
            )}
          </span>
        }
        actions={
          <>
            <BackLink />
            {can.edit && (
              <Button asChild variant="outline">
                <Link href={`/purchases/edit/?id=${p.id}`}>
                  <Pencil /> Edit
                </Link>
              </Button>
            )}
            {can.approve && (
              <Button onClick={() => setDialog("approve")}>
                <CheckCheck /> Approve
              </Button>
            )}
            {can.receive && (
              <Button onClick={() => setDialog("receive")}>
                <PackageCheck /> Receive goods
              </Button>
            )}
            {can.pay && (
              <Button variant="outline" onClick={() => setDialog("pay")}>
                <HandCoins /> Record payment
              </Button>
            )}
            {can.return && (
              <Button variant="outline" onClick={() => setDialog("return")}>
                <Undo2 /> Return goods
              </Button>
            )}
            {can.close && (
              <Button variant="outline" onClick={() => setDialog("close")}>
                <CircleSlash /> Close order
              </Button>
            )}
            {can.cancel && (
              <Button variant="destructive" onClick={() => setDialog("cancel")}>
                <Ban /> Cancel order
              </Button>
            )}
          </>
        }
      />

      {p.status === "CANCELLED" && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="text-sm">
            <span className="font-medium text-destructive">Cancelled</span>
            {p.cancelledAt && ` on ${formatDateTime(p.cancelledAt)}`}
            {p.cancelReason && `: ${p.cancelReason}`}
          </CardContent>
        </Card>
      )}
      {p.status === "CLOSED" && p.cancelReason && (
        <Card className="bg-muted/40">
          <CardContent className="text-sm">
            <span className="font-medium">Closed before full delivery:</span> {p.cancelReason}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <Detail label="Supplier">
                  {permissions.has("suppliers:view") ? (
                    <Link
                      href={`/suppliers/view/?id=${p.supplier.id}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {p.supplier.name}
                    </Link>
                  ) : (
                    p.supplier.name
                  )}{" "}
                  <span className="font-mono text-xs text-muted-foreground">{p.supplier.code}</span>
                </Detail>
                <Detail label="Receiving branch">{p.branch.name}</Detail>
                <Detail label="Expected delivery">
                  {p.expectedDate ? formatBusinessDate(p.expectedDate) : "—"}
                </Detail>
                <Detail label="Supplier invoice">
                  {p.supplierInvoiceNumber ?? "—"}
                  {p.supplierInvoiceDate && ` · ${formatBusinessDate(p.supplierInvoiceDate)}`}
                </Detail>
                <Detail label="Created by">
                  {p.createdBy.name} · {formatDateTime(p.createdAt)}
                </Detail>
                <Detail label="Approved by">
                  {p.approvedBy
                    ? `${p.approvedBy.name} · ${formatDateTime(p.approvedAt)}`
                    : "Not yet approved"}
                </Detail>
                {p.receivedAt && (
                  <Detail label="Fully received">{formatDateTime(p.receivedAt)}</Detail>
                )}
                {p.note && (
                  <Detail label="Note" className="sm:col-span-2">
                    <span className="whitespace-pre-line">{p.note}</span>
                  </Detail>
                )}
              </dl>
              {showReceiving && (
                <div className="mt-5 space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Received</span>
                    <span className="tabular-nums">
                      {formatQuantity(received)} of {formatQuantity(ordered)} units
                    </span>
                  </div>
                  <Progress value={progress} aria-label="Share of ordered units received" />
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="gap-0 pb-0">
            <CardHeader className="pb-4">
              <CardTitle>Items</CardTitle>
              <CardDescription>
                {p.items.length} {p.items.length === 1 ? "line" : "lines"} · costs exclude VAT
              </CardDescription>
            </CardHeader>
            <DataTable<PurchaseLine>
              inset
              caption="Purchase items"
              rows={p.items}
              rowKey={(i) => i.id}
              columns={[
                {
                  key: "item",
                  header: "Item",
                  cell: (i) => (
                    <div>
                      <p className="font-medium">{i.product.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">{i.product.sku}</p>
                    </div>
                  ),
                },
                {
                  key: "ordered",
                  header: "Ordered",
                  align: "right",
                  cell: (i) => formatLineQuantity(i.quantityOrdered, i),
                },
                {
                  key: "received",
                  header: "Received",
                  align: "right",
                  cell: (i) => (
                    <span
                      className={
                        Number(i.quantityOutstanding) > 0 && showReceiving
                          ? "text-amber-700 dark:text-amber-400"
                          : undefined
                      }
                    >
                      {formatLineQuantity(i.quantityReceived, i)}
                    </span>
                  ),
                  hideBelow: "sm",
                },
                {
                  key: "returned",
                  header: "Returned",
                  align: "right",
                  cell: (i) =>
                    Number(i.quantityReturned) > 0
                      ? formatLineQuantity(i.quantityReturned, i)
                      : "—",
                  hideBelow: "lg",
                },
                {
                  key: "cost",
                  header: "Unit cost",
                  align: "right",
                  cell: (i) => (
                    <div>
                      {i.packaging ? (
                        <>
                          <p>
                            {formatMoney(i.packageUnitCost)} / {i.packaging.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatMoney(i.unitCost)} / {i.product.unit.abbreviation}
                          </p>
                        </>
                      ) : (
                        <p>{formatMoney(i.unitCost)}</p>
                      )}
                      {i.landedUnitCost !== i.unitCost && (
                        <p className="text-xs text-muted-foreground">
                          landed {formatMoney(i.landedUnitCost)}
                          {i.packaging ? ` / ${i.product.unit.abbreviation}` : ""}
                        </p>
                      )}
                    </div>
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
                  key: "vat",
                  header: "VAT",
                  align: "right",
                  cell: (i) => (
                    <div>
                      <p>{formatMoney(i.taxAmount)}</p>
                      <p className="text-xs text-muted-foreground">{formatPercent(i.taxRate)}</p>
                    </div>
                  ),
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
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Totals</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                <Row label="Subtotal" value={formatMoney(t.subtotal)} />
                {Number(t.shippingCost) > 0 && (
                  <Row label="Shipping" value={formatMoney(t.shippingCost)} />
                )}
                {Number(t.otherCharges) > 0 && (
                  <Row label="Other charges" value={formatMoney(t.otherCharges)} />
                )}
                {Number(t.discountAmount) > 0 && (
                  <Row label="Order discount" value={`-${formatMoney(t.discountAmount)}`} />
                )}
                <Row label="VAT" value={formatMoney(t.taxTotal)} />
                <Row label="Order total" value={formatMoney(t.grandTotal)} strong />
                {showReceiving && (
                  <>
                    <Row label="Received value" value={formatMoney(t.receivedTotal)} />
                    {Number(t.returnedTotal) > 0 && (
                      <Row label="Returned" value={`-${formatMoney(t.returnedTotal)}`} />
                    )}
                    <Row label="Paid" value={formatMoney(t.amountPaid)} />
                    <Row label="Due now" value={formatMoney(t.amountDue)} strong />
                    {payable > toCents(t.amountDue) && (
                      <p className="pt-1 text-xs text-muted-foreground">
                        Up to {formatMoney(fromCents(payable))} can be paid in advance for goods not
                        yet delivered.
                      </p>
                    )}
                  </>
                )}
              </dl>
            </CardContent>
          </Card>

          {showReceiving && (
            <>
              <HistoryCard
                title="Goods receipts"
                description="Deliveries booked into stock"
                empty="Nothing received yet."
                rows={p.receipts.map((r) => ({
                  id: r.id,
                  title: r.receiptNumber,
                  meta: formatDateTime(r.receivedAt),
                  amount: formatMoney(r.totalCost),
                }))}
              />
              <HistoryCard
                title="Payments"
                description="Paid to the supplier against this order"
                empty="No payments yet."
                rows={p.payments.map((x) => ({
                  id: x.id,
                  title: `${x.paymentNumber} · ${paymentMethodLabel(x.method)}`,
                  meta: formatDateTime(x.paidAt),
                  amount: formatMoney(x.amount),
                }))}
              />
              {p.returns.length > 0 && (
                <HistoryCard
                  title="Returns"
                  description="Goods sent back to the supplier"
                  empty=""
                  rows={p.returns.map((r) => ({
                    id: r.id,
                    title: r.returnNumber,
                    meta: formatDateTime(r.createdAt),
                    amount: `-${formatMoney(r.totalAmount)}`,
                  }))}
                />
              )}
            </>
          )}
        </div>
      </div>

      <AlertDialog
        open={dialog === "approve"}
        onOpenChange={(o) => !approve.isPending && setDialog(o ? "approve" : null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Approve {p.purchaseNumber}?</AlertDialogTitle>
            <AlertDialogDescription>
              The {formatMoney(t.grandTotal)} order to {p.supplier.name} becomes final: it can no
              longer be edited, and goods can be received against it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={approve.isPending}>Not yet</AlertDialogCancel>
            <AlertDialogAction
              disabled={approve.isPending}
              onClick={(e) => {
                e.preventDefault();
                approve.mutate();
              }}
            >
              Approve order
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {can.cancel && (
        <PurchaseReasonDialog
          purchase={p}
          action="cancel"
          open={dialog === "cancel"}
          onOpenChange={(o) => setDialog(o ? "cancel" : null)}
        />
      )}
      {can.close && (
        <PurchaseReasonDialog
          purchase={p}
          action="close"
          open={dialog === "close"}
          onOpenChange={(o) => setDialog(o ? "close" : null)}
        />
      )}
      {can.receive && (
        <ReceiveGoodsDialog
          purchase={p}
          open={dialog === "receive"}
          onOpenChange={(o) => setDialog(o ? "receive" : null)}
        />
      )}
      {can.return && (
        <PurchaseReturnDialog
          purchase={p}
          open={dialog === "return"}
          onOpenChange={(o) => setDialog(o ? "return" : null)}
        />
      )}
      {can.pay && (
        <SupplierPaymentDialog
          supplier={p.supplier}
          purchase={{
            id: p.id,
            purchaseNumber: p.purchaseNumber,
            amountDue: fromCents(toCents(t.amountDue) > 0 ? toCents(t.amountDue) : payable),
          }}
          open={dialog === "pay"}
          onOpenChange={(o) => setDialog(o ? "pay" : null)}
        />
      )}
    </>
  );
}

function Detail({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={
        strong ? "flex justify-between border-t pt-2 font-semibold" : "flex justify-between"
      }
    >
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function HistoryCard({
  title,
  description,
  empty,
  rows,
}: {
  title: string;
  description: string;
  empty: string;
  rows: Array<{ id: string; title: string; meta: string; amount: string }>;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y text-sm">
            {rows.map((r) => (
              <li
                key={r.id}
                className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.title}</p>
                  <p className="text-xs text-muted-foreground">{r.meta}</p>
                </div>
                <span className="shrink-0 tabular-nums">{r.amount}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function BackLink() {
  return (
    <Button asChild variant="ghost">
      <Link href="/purchases">
        <ArrowLeft /> All purchases
      </Link>
    </Button>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-72" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-96 lg:col-span-2" />
        <Skeleton className="h-96" />
      </div>
    </div>
  );
}
