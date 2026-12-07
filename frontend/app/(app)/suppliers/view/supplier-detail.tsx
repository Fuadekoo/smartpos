"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CalendarClock,
  ClipboardList,
  HandCoins,
  Pencil,
  Plus,
  Power,
  PowerOff,
  ReceiptText,
  Trash2,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { useState } from "react";
import { toast } from "sonner";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatCard } from "@/components/data/stat-card";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { SupplierFormDialog } from "@/components/purchasing/supplier-form-dialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api/client";
import {
  type PurchaseSummary,
  purchasesApi,
  type Supplier,
  type SupplierPayment,
  type SupplierStatement,
  suppliersApi,
} from "@/lib/api/purchasing";
import { businessDayBounds, businessToday, presetRange } from "@/lib/dates";
import {
  formatBusinessDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  humanize,
  paymentMethodLabel,
} from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";

export function SupplierDetail() {
  const id = useSearchParams().get("id") ?? "";
  const url = useUrlState();
  const router = useRouter();
  const queryClient = useQueryClient();
  const permissions = useAuthStore((s) => s.permissions);
  const [dialog, setDialog] = useState<"edit" | "pay" | "toggle" | "delete" | null>(null);

  const supplier = useQuery({
    queryKey: ["supplier", id],
    queryFn: () => suppliersApi.get(id),
    enabled: Boolean(id),
  });

  const toggle = useMutation({
    mutationFn: (isActive: boolean) => suppliersApi.update(id, { isActive }),
    onSuccess: (s) => {
      queryClient.setQueryData(["supplier", id], s);
      void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      toast.success(s.isActive ? `${s.name} reactivated` : `${s.name} deactivated`, {
        description: s.isActive ? undefined : "It won't be offered on new purchase orders.",
      });
      setDialog(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDialog(null);
    },
  });
  const remove = useMutation({
    mutationFn: () => suppliersApi.remove(id),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      queryClient.removeQueries({ queryKey: ["supplier", id] });
      toast.success(
        result?.mode === "soft" ? "Supplier archived" : "Supplier deleted",
        result?.mode === "soft"
          ? { description: "Its purchase history is kept for reports." }
          : undefined,
      );
      router.replace("/suppliers");
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDialog(null);
    },
  });

  if (!id) return <EmptyState title="No supplier selected" action={<BackLink />} />;
  if (supplier.isError)
    return <QueryError error={supplier.error} onRetry={() => void supplier.refetch()} />;
  if (supplier.isPending) return <DetailSkeleton />;

  const s = supplier.data;
  const balance = Number(s.currentBalance);
  const can = {
    manage: permissions.has("suppliers:manage"),
    pay: permissions.has("supplier_payments:manage"),
    order: permissions.has("purchases:create") && s.isActive,
    purchases: permissions.has("purchases:view"),
  };
  const tab = url.get("tab") ?? (can.purchases ? "purchases" : "payments");

  return (
    <>
      <PageHeader
        title={s.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{s.code}</span>
            <StatusBadge status={s.isActive ? "ACTIVE" : "INACTIVE"} />
          </span>
        }
        actions={
          <>
            <BackLink />
            {can.order && (
              <Button asChild variant="outline">
                <Link href={`/purchases/edit/?supplier=${s.id}`}>
                  <Plus /> New order
                </Link>
              </Button>
            )}
            {can.pay && (
              <Button onClick={() => setDialog("pay")}>
                <HandCoins /> Record payment
              </Button>
            )}
            {can.manage && (
              <>
                <Button variant="outline" onClick={() => setDialog("edit")}>
                  <Pencil /> Edit
                </Button>
                <Button variant="outline" onClick={() => setDialog("toggle")}>
                  {s.isActive ? <PowerOff /> : <Power />}
                  {s.isActive ? "Deactivate" : "Reactivate"}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Delete supplier"
                  onClick={() => setDialog("delete")}
                >
                  <Trash2 />
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label={balance < 0 ? "Advance (they owe us)" : "Balance owed"}
          value={formatMoney(Math.abs(balance))}
          icon={Wallet}
          tone={balance > 0 ? "warning" : "default"}
          hint={balance === 0 ? "All settled" : balance > 0 ? "We owe this supplier" : undefined}
        />
        <StatCard
          label="Payment terms"
          value={s.paymentTermsDays > 0 ? `${s.paymentTermsDays} days` : "On delivery"}
          icon={CalendarClock}
        />
        <StatCard
          label="Purchases"
          value={formatNumber(s.purchaseCount)}
          icon={ClipboardList}
          hint={`Supplier since ${formatBusinessDate(s.createdAt.slice(0, 10))}`}
        />
      </div>

      <ContactCard supplier={s} />

      <Tabs value={tab} onValueChange={(v) => url.set({ tab: v })} className="gap-4">
        <TabsList>
          {can.purchases && <TabsTrigger value="purchases">Purchases</TabsTrigger>}
          <TabsTrigger value="payments">Payments</TabsTrigger>
          <TabsTrigger value="statement">Statement</TabsTrigger>
        </TabsList>
        {can.purchases && (
          <TabsContent value="purchases">
            <SupplierPurchases supplierId={s.id} />
          </TabsContent>
        )}
        <TabsContent value="payments">
          <SupplierPayments supplierId={s.id} />
        </TabsContent>
        <TabsContent value="statement">
          <Statement supplierId={s.id} />
        </TabsContent>
      </Tabs>

      {can.manage && (
        <SupplierFormDialog
          supplier={s}
          open={dialog === "edit"}
          onOpenChange={(o) => setDialog(o ? "edit" : null)}
        />
      )}
      {can.pay && (
        <SupplierPaymentDialog
          supplier={s}
          open={dialog === "pay"}
          onOpenChange={(o) => setDialog(o ? "pay" : null)}
        />
      )}

      <AlertDialog
        open={dialog === "toggle"}
        onOpenChange={(o) => !toggle.isPending && setDialog(o ? "toggle" : null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {s.isActive ? `Deactivate ${s.name}?` : `Reactivate ${s.name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {s.isActive
                ? "You won't be able to choose this supplier on new purchase orders. Existing orders, payments and the statement are unaffected."
                : "The supplier can be chosen on purchase orders again."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={toggle.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={toggle.isPending}
              onClick={(e) => {
                e.preventDefault();
                toggle.mutate(!s.isActive);
              }}
            >
              {s.isActive ? "Deactivate" : "Reactivate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !remove.isPending && setDialog(o ? "delete" : null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {s.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {balance !== 0
                ? `The balance must be settled first (currently ${formatMoney(s.currentBalance)}).`
                : s.purchaseCount > 0
                  ? "This supplier has history, so it will be archived: hidden from lists but kept on old purchases and reports."
                  : "This supplier has never been used and will be removed permanently."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Keep</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending || balance !== 0}
              onClick={(e) => {
                e.preventDefault();
                remove.mutate();
              }}
            >
              Delete supplier
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ContactCard({ supplier: s }: { supplier: Supplier }) {
  const address = [s.address, s.city, s.region, s.country].filter(Boolean).join(", ");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Contact and tax details</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <Detail label="Contact person">{s.contactPerson}</Detail>
          <Detail label="Phone">
            {s.phone && (
              <a href={`tel:${s.phone}`} className="underline-offset-4 hover:underline">
                {s.phone}
              </a>
            )}
            {s.alternatePhone && ` · ${s.alternatePhone}`}
          </Detail>
          <Detail label="Email">
            {s.email && (
              <a
                href={`mailto:${s.email}`}
                className="break-all underline-offset-4 hover:underline"
              >
                {s.email}
              </a>
            )}
          </Detail>
          <Detail label="Address">{address}</Detail>
          <Detail label="TIN">{s.tinNumber}</Detail>
          <Detail label="VAT registration">{s.vatRegistrationNo}</Detail>
          {s.notes && (
            <Detail label="Notes" className="sm:col-span-2 lg:col-span-3">
              <span className="whitespace-pre-line">{s.notes}</span>
            </Detail>
          )}
        </dl>
      </CardContent>
    </Card>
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
  const empty =
    children === null || children === undefined || children === "" || children === false;
  return (
    <div className={className}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">
        {empty ? <span className="text-muted-foreground">—</span> : children}
      </dd>
    </div>
  );
}

function SupplierPurchases({ supplierId }: { supplierId: string }) {
  const router = useRouter();
  const [page, setPage] = useState(1);
  const purchases = useQuery({
    queryKey: ["purchases", { supplierId, page }],
    queryFn: () => purchasesApi.list({ supplierId, page }),
    placeholderData: keepPreviousData,
  });

  return (
    <Card className="gap-0 py-0">
      {purchases.isError ? (
        <QueryError error={purchases.error} onRetry={() => void purchases.refetch()} />
      ) : (
        <>
          <DataTable<PurchaseSummary>
            inset
            caption="Purchases from this supplier"
            loading={purchases.isPending}
            rows={purchases.data?.items}
            rowKey={(p) => p.id}
            onRowClick={(p) => router.push(`/purchases/view/?id=${p.id}`)}
            empty={
              <EmptyState icon={<ClipboardList />} title="No purchases from this supplier yet" />
            }
            columns={[
              {
                key: "number",
                header: "PO",
                cell: (p) => (
                  <span className="font-mono text-xs font-medium">{p.purchaseNumber}</span>
                ),
              },
              {
                key: "date",
                header: "Ordered",
                cell: (p) => formatDateTime(p.orderDate),
                hideBelow: "md",
              },
              { key: "branch", header: "Branch", cell: (p) => p.branch.name, hideBelow: "lg" },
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
                cell: (p) => (Number(p.amountDue) > 0 ? formatMoney(p.amountDue) : "—"),
                hideBelow: "sm",
              },
              {
                key: "total",
                header: "Total",
                align: "right",
                cell: (p) => <span className="font-medium">{formatMoney(p.grandTotal)}</span>,
              },
            ]}
          />
          <DataPagination pagination={purchases.data?.pagination} onPageChange={setPage} />
        </>
      )}
    </Card>
  );
}

function SupplierPayments({ supplierId }: { supplierId: string }) {
  const [page, setPage] = useState(1);
  const payments = useQuery({
    queryKey: ["supplier-payments", supplierId, page],
    queryFn: () => suppliersApi.payments(supplierId, { page }),
    placeholderData: keepPreviousData,
  });

  return (
    <Card className="gap-0 py-0">
      {payments.isError ? (
        <QueryError error={payments.error} onRetry={() => void payments.refetch()} />
      ) : (
        <>
          <DataTable<SupplierPayment>
            inset
            caption="Payments to this supplier"
            loading={payments.isPending}
            rows={payments.data?.items}
            rowKey={(p) => p.id}
            empty={<EmptyState icon={<HandCoins />} title="No payments recorded yet" />}
            columns={[
              {
                key: "number",
                header: "Payment",
                cell: (p) => (
                  <div>
                    <p className="font-mono text-xs font-medium">{p.paymentNumber}</p>
                    <p className="text-xs text-muted-foreground sm:hidden">
                      {formatDateTime(p.paidAt)}
                    </p>
                  </div>
                ),
              },
              {
                key: "date",
                header: "Paid",
                cell: (p) => formatDateTime(p.paidAt),
                hideBelow: "sm",
              },
              {
                key: "method",
                header: "Method",
                cell: (p) => (
                  <div>
                    <p>{paymentMethodLabel(p.method)}</p>
                    {p.reference && <p className="text-xs text-muted-foreground">{p.reference}</p>}
                  </div>
                ),
                hideBelow: "md",
              },
              {
                key: "purchase",
                header: "Applied to",
                cell: (p) =>
                  p.purchase ? (
                    <Link
                      href={`/purchases/view/?id=${p.purchase.id}`}
                      className="font-mono text-xs underline-offset-4 hover:underline"
                    >
                      {p.purchase.purchaseNumber}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">On account</span>
                  ),
                hideBelow: "lg",
              },
              {
                key: "by",
                header: "By",
                cell: (p) => (
                  <span>
                    {p.createdBy.name}
                    <span className="text-xs text-muted-foreground"> · {p.branch.code}</span>
                  </span>
                ),
                hideBelow: "lg",
              },
              {
                key: "amount",
                header: "Amount",
                align: "right",
                cell: (p) => <span className="font-medium">{formatMoney(p.amount)}</span>,
              },
            ]}
          />
          <DataPagination pagination={payments.data?.pagination} onPageChange={setPage} />
        </>
      )}
    </Card>
  );
}

type Entry = SupplierStatement["entries"][number];

function Statement({ supplierId }: { supplierId: string }) {
  const [range, setRange] = useState(() => presetRange("last90", businessToday()));
  const bounds = businessDayBounds(range);
  const statement = useQuery({
    queryKey: ["supplier-statement", supplierId, bounds],
    queryFn: () => suppliersApi.statement(supplierId, bounds),
    placeholderData: keepPreviousData,
  });
  const st = statement.data;

  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="pb-4">
        <CardTitle>Account statement</CardTitle>
        <CardDescription>
          Credit = goods received (we owe more); debit = payments and returns (we owe less).
        </CardDescription>
        <div className="pt-2">
          <DateRangePicker value={range} onChange={setRange} className="sm:w-60" />
        </div>
      </CardHeader>
      {statement.isError ? (
        <QueryError error={statement.error} onRetry={() => void statement.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 border-y bg-muted/30 px-6 py-3 text-sm sm:grid-cols-4">
            <Figure label="Opening balance" value={st?.openingBalance} />
            <Figure label="Credits" value={st?.totalCredit} />
            <Figure label="Debits" value={st?.totalDebit} />
            <Figure label="Closing balance" value={st?.closingBalance} strong />
          </div>
          <DataTable<Entry>
            inset
            caption="Statement entries"
            loading={statement.isPending}
            rows={st?.entries}
            rowKey={(e, i) => `${e.date}-${i}`}
            empty={
              <EmptyState
                icon={<ReceiptText />}
                title="No activity in this period"
                description="Try a longer date range."
              />
            }
            columns={[
              { key: "date", header: "Date", cell: (e) => formatDateTime(e.date) },
              {
                key: "type",
                header: "Entry",
                cell: (e) => (
                  <div>
                    <p>{humanize(e.type)}</p>
                    <p className="text-xs text-muted-foreground">
                      {[e.referenceNo, e.description].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                ),
              },
              {
                key: "debit",
                header: "Debit",
                align: "right",
                cell: (e) => (Number(e.debit) > 0 ? formatMoney(e.debit) : "—"),
                hideBelow: "sm",
              },
              {
                key: "credit",
                header: "Credit",
                align: "right",
                cell: (e) => (Number(e.credit) > 0 ? formatMoney(e.credit) : "—"),
                hideBelow: "sm",
              },
              {
                key: "balance",
                header: "Balance",
                align: "right",
                cell: (e) => <span className="font-medium">{formatMoney(e.balance)}</span>,
              },
            ]}
          />
        </>
      )}
    </Card>
  );
}

function Figure({ label, value, strong }: { label: string; value?: string; strong?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      {value === undefined ? (
        <Skeleton className="mt-1 h-5 w-20" />
      ) : (
        <p className={strong ? "font-semibold tabular-nums" : "tabular-nums"}>
          {formatMoney(value)}
        </p>
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Button asChild variant="ghost">
      <Link href="/suppliers">
        <ArrowLeft /> Suppliers
      </Link>
    </Button>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-72" />
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-40" />
      <Skeleton className="h-80" />
    </div>
  );
}
