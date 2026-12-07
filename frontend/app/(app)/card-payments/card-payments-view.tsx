"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Smartphone, Undo2, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { FormAlert } from "@/components/forms/form-alert";
import { PageHeader } from "@/components/layout/page-header";
import { useCardConfig } from "@/components/payments/use-card-config";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useUrlState } from "@/hooks/use-url-state";
import {
  type CardOutcome,
  type CardPayment,
  type CardPaymentStatus,
  cardPaymentsApi,
  TAP_TO_PHONE_PROVIDER,
} from "@/lib/api/card-payments";
import { errorMessage } from "@/lib/api/client";
import { formatDateTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePermission } from "@/stores/auth-store";
import { TestCards } from "./test-cards";

const STATUS_STYLE: Record<CardPaymentStatus, { label: string; tone: string }> = {
  PENDING: { label: "Pending", tone: "bg-amber-500/15 text-amber-800 dark:text-amber-400" },
  APPROVED: { label: "Approved", tone: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" },
  DECLINED: { label: "Declined", tone: "bg-destructive/10 text-destructive" },
  FAILED: { label: "Failed", tone: "bg-destructive/10 text-destructive" },
  CANCELLED: { label: "Cancelled", tone: "bg-muted text-muted-foreground" },
  VOIDED: { label: "Voided", tone: "bg-muted text-muted-foreground" },
  PARTIALLY_REFUNDED: {
    label: "Partly refunded",
    tone: "bg-sky-500/12 text-sky-700 dark:text-sky-400",
  },
  REFUNDED: { label: "Refunded", tone: "bg-muted text-muted-foreground" },
};

function CardStatus({ payment }: { payment: Pick<CardPayment, "status" | "outcome"> }) {
  const style = STATUS_STYLE[payment.status];
  const attention: CardOutcome = "attention";
  return (
    <Badge
      variant="secondary"
      className={cn(
        "font-medium",
        payment.outcome === attention ? "bg-amber-500/25 text-amber-900" : style.tone,
      )}
    >
      {payment.outcome === attention ? "Needs attention" : style.label}
    </Badge>
  );
}

export function CardPaymentsView() {
  const url = useUrlState();
  const { branchId } = useActiveBranch();
  const config = useCardConfig();
  const [selected, setSelected] = useState<CardPayment | null>(null);
  const testMode = Boolean(config.data?.testMode);
  const tab = url.get("tab") === "test-cards" && testMode ? "test-cards" : "payments";
  const search = url.get("q") ?? "";
  const tapEnabled = Boolean(config.data?.tapToPhone?.enabled);
  /** Daily check: phone taps nobody has ticked off against the Business Center. */
  const toCheck = url.get("check") === "1";

  const query = {
    page: url.page,
    search: search || undefined,
    branchId: branchId ?? undefined,
    ...(toCheck ? { provider: TAP_TO_PHONE_PROVIDER, verified: false } : {}),
  };
  const payments = useQuery({
    queryKey: ["card-payments", "list", query],
    queryFn: () => cardPaymentsApi.list(query),
    placeholderData: keepPreviousData,
    enabled: tab === "payments",
  });

  return (
    <>
      <PageHeader
        title="Card payments"
        description={
          config.data && !config.data.enabled && !tapEnabled
            ? "The card gateway is off (PAYMENT_PROVIDER=disabled). Card sales are recorded manually."
            : "Card charges (card form and phone taps), with their status and history."
        }
        actions={
          config.data?.enabled || tapEnabled ? (
            <Badge variant={testMode ? "secondary" : "default"}>
              {testMode ? "Test" : "Live"}
              {config.data?.provider ? ` · ${config.data.provider}` : ""}
              {tapEnabled
                ? ` · phone tap${config.data?.tapToPhone.mode === "mock" ? " (simulated)" : ""}`
                : ""}
            </Badge>
          ) : null
        }
      />
      <Tabs value={tab} onValueChange={(v) => url.set({ tab: v === "payments" ? null : v })}>
        <TabsList>
          <TabsTrigger value="payments">Payments</TabsTrigger>
          {testMode && <TabsTrigger value="test-cards">Test cards</TabsTrigger>}
        </TabsList>

        <TabsContent value="payments" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={search}
              onChange={(q) => url.set({ q })}
              placeholder="Invoice, last 4 digits or gateway id"
              label="Search card payments"
            />
            {tapEnabled && (
              <Button
                variant={toCheck ? "secondary" : "outline"}
                size="sm"
                aria-pressed={toCheck}
                onClick={() => url.set({ check: toCheck ? null : "1" })}
              >
                <Smartphone /> Phone taps to check
              </Button>
            )}
          </div>
          <Card className="gap-0 py-0">
            {payments.isError ? (
              <QueryError error={payments.error} onRetry={() => void payments.refetch()} />
            ) : (
              <>
                <DataTable<CardPayment>
                  inset
                  caption="Card payments"
                  loading={payments.isPending}
                  rows={payments.data?.items}
                  rowKey={(p) => p.id}
                  onRowClick={setSelected}
                  empty={
                    <EmptyState
                      title={toCheck ? "Every phone tap is checked" : "No card payments yet"}
                    />
                  }
                  columns={[
                    { key: "date", header: "Date", cell: (p) => formatDateTime(p.createdAt) },
                    {
                      key: "card",
                      header: "Card",
                      cell: (p) => (
                        <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                          {p.provider === TAP_TO_PHONE_PROVIDER && (
                            <Smartphone
                              className="size-3.5 text-muted-foreground"
                              aria-label="Phone tap"
                            />
                          )}
                          {p.cardBrand ?? "Card"} {p.maskedPan ?? ""}
                        </span>
                      ),
                    },
                    {
                      key: "sale",
                      header: "Sale",
                      cell: (p) => (
                        <span className="font-mono text-xs">{p.invoiceNumber ?? "—"}</span>
                      ),
                      hideBelow: "md",
                    },
                    {
                      key: "cashier",
                      header: "Cashier",
                      cell: (p) => p.initiatedBy.name,
                      hideBelow: "lg",
                    },
                    { key: "status", header: "Status", cell: (p) => <CardStatus payment={p} /> },
                    {
                      key: "amount",
                      header: "Amount",
                      align: "right",
                      cell: (p) => (
                        <span className="font-medium tabular-nums">
                          {formatMoney(p.amount)} {p.currency}
                        </span>
                      ),
                    },
                  ]}
                />
                <DataPagination pagination={payments.data?.pagination} onPageChange={url.setPage} />
              </>
            )}
          </Card>
        </TabsContent>

        {testMode && config.data && (
          <TabsContent value="test-cards">
            <TestCards config={config.data} />
          </TabsContent>
        )}
      </Tabs>

      <PaymentSheet paymentId={selected?.id ?? null} onClose={() => setSelected(null)} />
    </>
  );
}

function PaymentSheet({ paymentId, onClose }: { paymentId: string | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const canVoid = usePermission("sales:cancel");
  const canRefund = usePermission("sales:return");
  const [action, setAction] = useState<"void" | "refund" | "verify" | null>(null);
  const [reason, setReason] = useState("");
  const [refunded, setRefunded] = useState("");

  const detail = useQuery({
    queryKey: ["card-payments", "detail", paymentId],
    queryFn: () => cardPaymentsApi.get(paymentId!),
    enabled: Boolean(paymentId),
  });

  const reverse = useMutation({
    mutationFn: () =>
      action === "verify"
        ? cardPaymentsApi.verify(paymentId!, {
            note: reason.trim(),
            ...(refunded.trim() ? { refundedAmount: refunded.trim() } : {}),
          })
        : action === "void"
          ? cardPaymentsApi.void(paymentId!, reason.trim())
          : cardPaymentsApi.refund(paymentId!, reason.trim()),
    meta: { silent: true },
    onSuccess: (payment) => {
      toast.success(
        action === "verify"
          ? "Marked as checked"
          : action === "void"
            ? "Card payment voided"
            : "Refund sent to the card",
      );
      setAction(null);
      setReason("");
      setRefunded("");
      queryClient.setQueryData(
        ["card-payments", "detail", paymentId],
        (old: CardPayment | undefined) => (old ? { ...old, ...payment } : payment),
      );
      void queryClient.invalidateQueries({ queryKey: ["card-payments"] });
    },
  });

  const p = detail.data;
  const holdsMoney = p && (p.status === "APPROVED" || p.status === "PARTIALLY_REFUNDED");
  const saleActive = p?.saleStatus === "COMPLETED";
  const isTap = p?.provider === TAP_TO_PHONE_PROVIDER;
  const canCheck = Boolean(p && isTap && canVoid && p.status !== "PENDING");

  return (
    <Sheet
      open={Boolean(paymentId)}
      onOpenChange={(o) => {
        if (!o) {
          setAction(null);
          reverse.reset();
          onClose();
        }
      }}
    >
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{p ? `${formatMoney(p.amount)} ${p.currency}` : "Card payment"}</SheetTitle>
          <SheetDescription>
            {p ? `${formatDateTime(p.createdAt)} · ${p.initiatedBy.name}` : "Loading…"}
          </SheetDescription>
        </SheetHeader>
        {detail.isError && (
          <QueryError error={detail.error} onRetry={() => void detail.refetch()} />
        )}
        {p && (
          <div className="space-y-5 px-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <CardStatus payment={p} />
              </dd>
              <dt className="text-muted-foreground">Card</dt>
              <dd className="font-mono">
                {p.cardBrand ?? "—"} {p.maskedPan ?? ""}
              </dd>
              <dt className="text-muted-foreground">Auth code</dt>
              <dd className="font-mono">{p.authCode ?? "—"}</dd>
              <dt className="text-muted-foreground">Sale</dt>
              <dd className="font-mono">
                {p.invoiceNumber ?? "not completed"} ({p.saleStatus.toLowerCase()})
              </dd>
              {p.refundedAmount !== "0.00" && (
                <>
                  <dt className="text-muted-foreground">Refunded</dt>
                  <dd>{formatMoney(p.refundedAmount)}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Gateway id</dt>
              <dd className="font-mono text-xs break-all">{p.providerTxnId ?? "—"}</dd>
              <dt className="text-muted-foreground">Environment</dt>
              <dd>{p.environment === "SANDBOX" ? "Sandbox (test)" : "Production"}</dd>
              {isTap && (
                <>
                  <dt className="text-muted-foreground">Phone</dt>
                  <dd>
                    {p.claimedBy ? (
                      <>
                        {p.claimedBy.name}{" "}
                        <span className="font-mono text-xs text-muted-foreground">
                          {p.claimedDeviceId}
                        </span>
                      </>
                    ) : (
                      "no phone took it"
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Checked</dt>
                  <dd>
                    {p.verifiedBy && p.verifiedAt
                      ? `${p.verifiedBy.name}, ${formatDateTime(p.verifiedAt)}`
                      : "not yet"}
                  </dd>
                </>
              )}
            </dl>
            {p.errorMessage && (
              <p className="rounded-md bg-muted p-2 text-xs">
                {p.errorCode && <span className="font-mono">{p.errorCode}: </span>}
                {p.errorMessage}
              </p>
            )}

            <section className="space-y-2">
              <h3 className="font-medium">History</h3>
              <ol className="space-y-2 border-l pl-3">
                {(p.events ?? []).map((e) => (
                  <li key={e.id}>
                    <p>
                      {e.toStatus
                        ? `${e.fromStatus ?? "—"} → ${e.toStatus}`
                        : e.type.replace(/_/g, " ").toLowerCase()}
                      <span className="text-muted-foreground"> · {e.source.toLowerCase()}</span>
                    </p>
                    {e.message && <p className="text-xs text-muted-foreground">{e.message}</p>}
                    <p className="text-xs text-muted-foreground">{formatDateTime(e.createdAt)}</p>
                  </li>
                ))}
              </ol>
            </section>

            {isTap && (
              <p className="text-xs text-muted-foreground">
                Charged on a phone: the result came from the phone, not the gateway. Compare it with
                the Business Center transaction report and mark it as checked. Refunds for phone
                taps are made in the Business Center, then recorded here.
              </p>
            )}

            {!isTap && holdsMoney && saleActive && (canVoid || canRefund) && (
              <p className="text-xs text-muted-foreground">
                To give this money back, cancel the sale or process a return with refund method
                Card: the gateway is updated automatically.
              </p>
            )}

            {action && (
              <Field>
                <FieldLabel htmlFor="card-reason">
                  {action === "verify"
                    ? "What you checked"
                    : `Reason for the ${action === "void" ? "void" : "refund"}`}
                </FieldLabel>
                <Textarea
                  id="card-reason"
                  value={reason}
                  maxLength={500}
                  placeholder={
                    action === "verify" ? "Matches Business Center transaction …" : undefined
                  }
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
            )}
            {action === "verify" && holdsMoney && (
              <Field>
                <FieldLabel htmlFor="card-refunded">Refunded in the Business Center</FieldLabel>
                <Input
                  id="card-refunded"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={refunded}
                  onChange={(e) => setRefunded(e.target.value)}
                />
                <FieldDescription>
                  Only if money was given back there. Leave empty when nothing was refunded.
                </FieldDescription>
              </Field>
            )}
            <FormAlert message={reverse.isError ? errorMessage(reverse.error) : null} />
          </div>
        )}
        {p && (canCheck || (!isTap && holdsMoney && !saleActive && (canVoid || canRefund))) && (
          <SheetFooter className="flex-row justify-end gap-2">
            {action ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => setAction(null)}
                  disabled={reverse.isPending}
                >
                  Back
                </Button>
                <Button
                  variant={action === "verify" ? "default" : "destructive"}
                  disabled={reason.trim().length < 3 || reverse.isPending}
                  onClick={() => reverse.mutate()}
                >
                  {action === "verify" ? "Mark as checked" : `Confirm ${action}`}
                </Button>
              </>
            ) : (
              <>
                {canCheck && (
                  <Button variant="outline" onClick={() => setAction("verify")}>
                    <CheckCheck /> {p.verifiedAt ? "Check again" : "Mark as checked"}
                  </Button>
                )}
                {!isTap && holdsMoney && !saleActive && canVoid && p.status === "APPROVED" && (
                  <Button variant="outline" onClick={() => setAction("void")}>
                    <XCircle /> Void
                  </Button>
                )}
                {!isTap && holdsMoney && !saleActive && canRefund && (
                  <Button variant="outline" onClick={() => setAction("refund")}>
                    <Undo2 /> Refund
                  </Button>
                )}
              </>
            )}
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
