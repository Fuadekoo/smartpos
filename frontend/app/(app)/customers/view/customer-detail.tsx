"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Banknote,
  CreditCard,
  HandCoins,
  MoreHorizontal,
  Pencil,
  Power,
  ShoppingBag,
  Star,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Balance } from "@/components/customers/balance";
import { CustomerFormDialog } from "@/components/customers/customer-form-dialog";
import { CustomerPaymentDialog } from "@/components/customers/customer-payment-dialog";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatCard } from "@/components/data/stat-card";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api/client";
import {
  type CustomerDetail,
  type CustomerPayment,
  customersApi,
  type StatementEntry,
} from "@/lib/api/customers";
import type { SaleSummary } from "@/lib/api/pos";
import { businessDayBounds, businessToday, type DateRange, presetRange } from "@/lib/dates";
import {
  formatDateTime,
  formatMoney,
  formatNumber,
  formatQuantity,
  humanize,
  paymentMethodLabel,
} from "@/lib/format";
import { toCents } from "@/lib/money";
import { useAuthStore } from "@/stores/auth-store";

export function CustomerDetailView() {
  const id = useSearchParams().get("id") ?? "";
  const router = useRouter();
  const url = useUrlState();
  const queryClient = useQueryClient();
  const permissions = useAuthStore((s) => s.permissions);
  const canManage = permissions.has("customers:manage");
  const canReceive = permissions.has("customer_payments:manage");
  const canCredit = permissions.has("customers:credit");
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [confirm, setConfirm] = useState<"deactivate" | "delete" | null>(null);
  const tab = url.get("tab") ?? "sales";

  const customer = useQuery({
    queryKey: ["customer", id],
    queryFn: () => customersApi.get(id),
    enabled: Boolean(id),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["customer", id] });
    void queryClient.invalidateQueries({ queryKey: ["customers"] });
    void queryClient.invalidateQueries({ queryKey: ["pos", "customers"] });
  };
  const toggle = useMutation({
    mutationFn: (active: boolean) => customersApi.update(id, { isActive: active }),
    meta: { silent: true },
    onSuccess: (c) => {
      refresh();
      toast.success(`${c.name} ${c.isActive ? "reactivated" : "deactivated"}`);
      setConfirm(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => customersApi.remove(id),
    meta: { silent: true },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      void queryClient.invalidateQueries({ queryKey: ["pos", "customers"] });
      queryClient.removeQueries({ queryKey: ["customer", id] });
      toast.success(result.mode === "soft" ? "Customer archived" : "Customer deleted", {
        description:
          result.mode === "soft" ? "Their sales history is kept for reporting." : undefined,
      });
      router.replace("/customers");
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setConfirm(null);
    },
  });

  if (!id) return <EmptyState title="No customer selected" action={<BackLink />} />;
  if (customer.isError)
    return <QueryError error={customer.error} onRetry={() => void customer.refetch()} />;
  if (customer.isPending) return <DetailSkeleton />;

  const c = customer.data;
  const owes = toCents(c.currentBalance) > 0;
  const hasLimit = toCents(c.creditLimit) > 0;
  const zeroBalance = toCents(c.currentBalance) === 0;

  return (
    <>
      <PageHeader
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs">{c.code}</span>
            {c.type === "BUSINESS" ? "· Business" : "· Individual"}
            {c.phone && ` · ${c.phone}`}
            <StatusBadge status={c.isActive ? "ACTIVE" : "INACTIVE"} />
          </span>
        }
        actions={
          <>
            <BackLink />
            {canReceive && (
              <Button onClick={() => setPaying(true)}>
                <HandCoins /> Receive payment
              </Button>
            )}
            {canManage && (
              <>
                <Button variant="outline" onClick={() => setEditing(true)}>
                  <Pencil /> Edit
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" aria-label="More actions">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {c.isActive ? (
                      <DropdownMenuItem onClick={() => setConfirm("deactivate")}>
                        <Power /> Deactivate
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate(true)}
                      >
                        <Power /> Reactivate
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={!zeroBalance}
                      onClick={() => setConfirm("delete")}
                    >
                      <Trash2 /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={toCents(c.currentBalance) < 0 ? "Store credit" : "Balance owed"}
          icon={Banknote}
          tone={
            owes
              ? hasLimit && toCents(c.availableCredit) === 0
                ? "critical"
                : "warning"
              : "default"
          }
          value={
            zeroBalance ? (
              formatMoney(0)
            ) : (
              <Balance value={c.currentBalance} className="font-semibold" />
            )
          }
          hint={owes ? "Outstanding on credit sales" : "Nothing outstanding"}
        />
        <StatCard
          label="Credit limit"
          icon={CreditCard}
          value={hasLimit ? formatMoney(c.creditLimit) : "Cash only"}
          hint={hasLimit ? `${formatMoney(c.availableCredit)} available` : "No credit allowed"}
        />
        <StatCard
          label="Total spent"
          icon={ShoppingBag}
          value={formatMoney(c.stats.totalSpent)}
          hint={`${formatNumber(c.stats.saleCount)} sales${
            c.stats.lastPurchaseAt ? ` · last ${formatDateTime(c.stats.lastPurchaseAt)}` : ""
          }`}
        />
        <StatCard
          label="Loyalty points"
          icon={Star}
          value={formatQuantity(c.loyaltyPoints)}
          hint={c.loyaltyCardNo ? `Card ${c.loyaltyCardNo}` : "No loyalty card"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <Tabs
            value={tab}
            onValueChange={(v) => url.set({ tab: v === "sales" ? null : v })}
            className="gap-4"
          >
            <TabsList>
              <TabsTrigger value="sales">Sales</TabsTrigger>
              <TabsTrigger value="payments">Payments</TabsTrigger>
              <TabsTrigger value="statement">Statement</TabsTrigger>
            </TabsList>
            <TabsContent value="sales">
              <SalesTab customerId={c.id} />
            </TabsContent>
            <TabsContent value="payments">
              <PaymentsTab customerId={c.id} />
            </TabsContent>
            <TabsContent value="statement">
              <StatementTab customerId={c.id} />
            </TabsContent>
          </Tabs>
        </div>
        <ProfileCard customer={c} showCredit={canCredit || hasLimit} />
      </div>

      {canManage && <CustomerFormDialog customer={c} open={editing} onOpenChange={setEditing} />}
      {canReceive && <CustomerPaymentDialog customer={c} open={paying} onOpenChange={setPaying} />}

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && !toggle.isPending && !remove.isPending && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "delete" ? `Delete ${c.name}?` : `Deactivate ${c.name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "delete"
                ? "Customers with purchase history are archived (their sales stay in reports); others are removed completely. This can't be undone."
                : "They can't be picked at the till or buy on credit until reactivated. Their history and balance are kept."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={toggle.isPending || remove.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant={confirm === "delete" ? "destructive" : "default"}
              disabled={toggle.isPending || remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (confirm === "delete") remove.mutate();
                else toggle.mutate(false);
              }}
            >
              {(toggle.isPending || remove.isPending) && <Spinner aria-hidden="true" />}
              {confirm === "delete" ? "Delete" : "Deactivate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ProfileCard({
  customer: c,
  showCredit,
}: {
  customer: CustomerDetail;
  showCredit: boolean;
}) {
  const rows: Array<[string, string | null]> = [
    ["Phone", c.phone],
    ["Email", c.email],
    ["Address", [c.address, c.city].filter(Boolean).join(", ") || null],
    ["TIN", c.tinNumber],
    ["Loyalty card", c.loyaltyCardNo],
    ["Registered at", c.registeredBranch?.code ?? null],
    ["Customer since", formatDateTime(c.createdAt)],
    ...(showCredit
      ? ([
          ["Credit limit", toCents(c.creditLimit) > 0 ? formatMoney(c.creditLimit) : "Cash only"],
          ["Available credit", formatMoney(c.availableCredit)],
        ] as Array<[string, string]>)
      : []),
    ...(toCents(c.stats.totalRefunded) > 0
      ? ([["Refunded to date", formatMoney(c.stats.totalRefunded)]] as Array<[string, string]>)
      : []),
  ];
  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>Contact and account details</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="space-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 text-right break-words">
                {value ?? <span className="text-muted-foreground">—</span>}
              </dd>
            </div>
          ))}
        </dl>
        {c.notes && (
          <div className="rounded-md bg-muted/50 p-3 text-sm whitespace-pre-line">{c.notes}</div>
        )}
      </CardContent>
    </Card>
  );
}

function SalesTab({ customerId }: { customerId: string }) {
  const router = useRouter();
  const canViewSales = useAuthStore(
    (s) => s.permissions.has("sales:view") || s.permissions.has("sales:view_all"),
  );
  const [page, setPage] = useState(1);
  const sales = useQuery({
    queryKey: ["customer", customerId, "sales", page],
    queryFn: () => customersApi.sales(customerId, { page }),
    placeholderData: keepPreviousData,
  });

  return (
    <Card className="gap-0 py-0">
      {sales.isError ? (
        <QueryError error={sales.error} onRetry={() => void sales.refetch()} />
      ) : (
        <>
          <DataTable<SaleSummary>
            inset
            caption="Purchase history"
            loading={sales.isPending}
            rows={sales.data?.items}
            rowKey={(s) => s.id}
            onRowClick={canViewSales ? (s) => router.push(`/sales/view/?id=${s.id}`) : undefined}
            empty={
              <EmptyState
                icon={<ShoppingBag />}
                title="No purchases yet"
                description="Sales made to this customer at your branches appear here."
              />
            }
            columns={[
              {
                key: "receipt",
                header: "Sale",
                cell: (s) => (
                  <span className="font-mono text-xs">
                    {s.invoiceNumber ?? s.receiptNumber ?? "—"}
                  </span>
                ),
              },
              {
                key: "date",
                header: "Date",
                cell: (s) => formatDateTime(s.completedAt ?? s.createdAt),
                hideBelow: "sm",
              },
              {
                key: "branch",
                header: "Branch",
                cell: (s) => s.branch.name,
                hideBelow: "lg",
              },
              {
                key: "status",
                header: "Status",
                cell: (s) => (
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge status={s.status} />
                    {s.isCreditSale && <StatusBadge status={s.paymentStatus} />}
                  </div>
                ),
                hideBelow: "md",
              },
              {
                key: "due",
                header: "Due",
                align: "right",
                cell: (s) =>
                  toCents(s.amountDue) > 0 ? (
                    <span className="text-destructive">{formatMoney(s.amountDue)}</span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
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
          <DataPagination pagination={sales.data?.pagination} onPageChange={setPage} />
        </>
      )}
    </Card>
  );
}

function PaymentsTab({ customerId }: { customerId: string }) {
  const [page, setPage] = useState(1);
  const payments = useQuery({
    queryKey: ["customer", customerId, "payments", page],
    queryFn: () => customersApi.payments(customerId, { page }),
    placeholderData: keepPreviousData,
  });

  return (
    <Card className="gap-0 py-0">
      {payments.isError ? (
        <QueryError error={payments.error} onRetry={() => void payments.refetch()} />
      ) : (
        <>
          <DataTable<CustomerPayment>
            inset
            caption="Payments received"
            loading={payments.isPending}
            rows={payments.data?.items}
            rowKey={(p) => p.id}
            empty={
              <EmptyState
                icon={<HandCoins />}
                title="No payments yet"
                description="Money received against this customer's account appears here."
              />
            }
            columns={[
              {
                key: "number",
                header: "Payment",
                cell: (p) => (
                  <div>
                    <p className="font-mono text-xs">{p.paymentNumber}</p>
                    <p className="text-xs text-muted-foreground sm:hidden">
                      {formatDateTime(p.paidAt)}
                    </p>
                  </div>
                ),
              },
              {
                key: "date",
                header: "Date",
                cell: (p) => formatDateTime(p.paidAt),
                hideBelow: "sm",
              },
              {
                key: "method",
                header: "Method",
                cell: (p) => (
                  <div>
                    <p>{paymentMethodLabel(p.method)}</p>
                    {(p.reference || p.provider) && (
                      <p className="text-xs text-muted-foreground">
                        {[p.provider, p.reference].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </div>
                ),
                hideBelow: "md",
              },
              {
                key: "sale",
                header: "Applied to",
                cell: (p) =>
                  p.sale ? (
                    <Link
                      href={`/sales/view/?id=${p.sale.id}`}
                      className="font-mono text-xs underline-offset-4 hover:underline"
                    >
                      {p.sale.invoiceNumber ?? "Sale"}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">Account</span>
                  ),
                hideBelow: "lg",
              },
              {
                key: "by",
                header: "Received by",
                cell: (p) => `${p.receivedBy.name} · ${p.branch.code}`,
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

function StatementTab({ customerId }: { customerId: string }) {
  const [range, setRange] = useState<DateRange>(() => presetRange("last90", businessToday()));
  const statement = useQuery({
    queryKey: ["customer", customerId, "statement", range],
    queryFn: () => customersApi.statement(customerId, businessDayBounds(range)),
    placeholderData: keepPreviousData,
  });
  const s = statement.data;

  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle>Account statement</CardTitle>
          <CardDescription>
            Debits are credit sales; credits are payments and returns.
          </CardDescription>
        </div>
        <DateRangePicker value={range} onChange={setRange} className="sm:w-60" />
      </CardHeader>
      {statement.isError ? (
        <QueryError error={statement.error} onRetry={() => void statement.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 border-t px-6 py-4 text-sm sm:grid-cols-4">
            <Figure label="Opening" value={s?.openingBalance} />
            <Figure label="Debits" value={s?.totalDebit} />
            <Figure label="Credits" value={s?.totalCredit} />
            <Figure label="Closing" value={s?.closingBalance} strong />
          </div>
          <DataTable<StatementEntry>
            inset
            caption="Statement entries"
            loading={statement.isPending}
            rows={s?.entries}
            rowKey={(e, i) => `${e.date}-${i}`}
            empty={
              <EmptyState
                title="No account activity"
                description="Nothing was charged or paid in this period."
              />
            }
            columns={[
              {
                key: "date",
                header: "Date",
                cell: (e) => <span className="whitespace-nowrap">{formatDateTime(e.date)}</span>,
              },
              {
                key: "detail",
                header: "Details",
                cell: (e) => (
                  <div className="min-w-0">
                    <p>{e.description ?? humanize(e.type)}</p>
                    <p className="text-xs text-muted-foreground">
                      {humanize(e.type)}
                      {e.referenceNo && ` · ${e.referenceNo}`}
                    </p>
                  </div>
                ),
                hideBelow: "md",
              },
              {
                key: "debit",
                header: "Debit",
                align: "right",
                cell: (e) => (toCents(e.debit) > 0 ? formatMoney(e.debit) : "—"),
              },
              {
                key: "credit",
                header: "Credit",
                align: "right",
                cell: (e) => (toCents(e.credit) > 0 ? formatMoney(e.credit) : "—"),
              },
              {
                key: "balance",
                header: "Balance",
                align: "right",
                cell: (e) => <span className="font-medium">{formatMoney(e.balance)}</span>,
                hideBelow: "sm",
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
      <p className="text-muted-foreground">{label}</p>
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
      <Link href="/customers">
        <ArrowLeft /> All customers
      </Link>
    </Button>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-72" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-80 lg:col-span-2" />
        <Skeleton className="h-80" />
      </div>
    </div>
  );
}
