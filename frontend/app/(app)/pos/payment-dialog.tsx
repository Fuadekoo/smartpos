"use client";

import {
  Banknote,
  CreditCard,
  Landmark,
  Plus,
  Smartphone,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { CardCheckout } from "@/components/payments/card-checkout";
import { TapCheckout } from "@/components/payments/tap-checkout";
import { FormAlert } from "@/components/forms/form-alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useT, useTDynamic } from "@/hooks/use-t";
import {
  type PaymentMethod,
  REFERENCE_REQUIRED,
  type SaleContext,
  type Tender,
} from "@/lib/api/pos";
import { formatMoney, paymentMethodLabel } from "@/lib/format";
import { fromCents, quickCashAmounts, sumCents, toCents } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { CartCustomer } from "@/stores/pos-store";
import { type Translate, translateEn } from "./i18n-helpers";

const METHOD_ICONS: Record<PaymentMethod, typeof Banknote> = {
  CASH: Banknote,
  MOBILE_MONEY: Smartphone,
  CARD: CreditCard,
  BANK_TRANSFER: Landmark,
  CHEQUE: Wallet,
  CUSTOMER_CREDIT: UserRound,
  OTHER: Wallet,
};

const PRIMARY_METHODS: PaymentMethod[] = ["CASH", "MOBILE_MONEY", "CARD", "BANK_TRANSFER"];
const OTHER_METHODS: PaymentMethod[] = ["CHEQUE", "CUSTOMER_CREDIT", "OTHER"];

interface Row {
  method: PaymentMethod;
  amount: string;
  reference: string;
}

const AMOUNT = /^\d*(\.\d{0,2})?$/;

/** Validates tenders against the total. Returns per-row errors and a form-level message. */
export function validateTenders(
  rows: Row[],
  totalCents: number,
  customer: CartCustomer | null,
  t: Translate = translateEn,
) {
  const rowErrors: Record<number, string> = {};
  rows.forEach((r, i) => {
    if (toCents(r.amount) <= 0) rowErrors[i] = t("pos.payment.enterAmount");
    else if (REFERENCE_REQUIRED.has(r.method) && !r.reference.trim())
      rowErrors[i] = t("pos.payment.enterReference");
    else if (r.method === "CUSTOMER_CREDIT" && !customer)
      rowErrors[i] = t("pos.payment.chooseCustomer");
  });
  const paid = sumCents(rows.map((r) => r.amount));
  const cash = sumCents(rows.filter((r) => r.method === "CASH").map((r) => r.amount));
  const change = Math.max(paid - totalCents, 0);
  let formError: string | null = null;
  if (paid < totalCents)
    formError = null; // shown as "remaining"
  else if (change > cash) formError = t("pos.payment.overpaid");
  const credit = sumCents(rows.filter((r) => r.method === "CUSTOMER_CREDIT").map((r) => r.amount));
  if (customer && credit > toCents(customer.availableCredit)) {
    formError = t("pos.payment.creditLimit", {
      name: customer.name,
      amount: formatMoney(customer.availableCredit),
    });
  }
  const valid = Object.keys(rowErrors).length === 0 && paid >= totalCents && !formError;
  return { rowErrors, formError, paid, change, remaining: Math.max(totalCents - paid, 0), valid };
}

/**
 * Card payments: through the gateway's card form (Visa Acceptance / mock), or
 * on a phone (tap to phone). Without either, CARD is recorded manually as before.
 */
export interface CardGateway {
  /** The secure card form (web gateway) is available. */
  web: boolean;
  /** Tap to phone is available: an Android phone charges the card. */
  tap: boolean;
  /** The order being paid: the current POS cart. */
  saleContext: () => SaleContext & { note?: string | null };
  /** The card was approved and the sale completed. */
  onPaid: (saleId: string) => void;
}

interface PaymentProps {
  /** Grand total from the current server quote. */
  total: string;
  customer: CartCustomer | null;
  submitting: boolean;
  error: string | null;
  onSubmit: (tenders: Tender[]) => void;
  onCancel: () => void;
  card?: CardGateway | null;
  onCardBusyChange?: (busy: boolean) => void;
  /**
   * Selling offline: card (needs the gateway online) and customer credit (needs
   * the live credit limit) are not offered; the sale is saved on this device.
   */
  offline?: boolean;
}

/** Methods that need the server at the moment of payment. */
// Card stays available offline: taken on the shop's stand-alone terminal and
// recorded with its approval code (now, or later from the sync panel).
const ONLINE_ONLY: ReadonlySet<PaymentMethod> = new Set(["CUSTOMER_CREDIT"]);

export function PaymentDialog({
  open,
  onOpenChange,
  ...props
}: Omit<PaymentProps, "onCancel"> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const [cardBusy, setCardBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !props.submitting && !cardBusy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("pos.payment.title")}</DialogTitle>
          <DialogDescription>{t("pos.payment.hint")}</DialogDescription>
        </DialogHeader>
        {/* Unmounted when closed, so every payment starts fresh. */}
        <PaymentForm
          {...props}
          onCancel={() => onOpenChange(false)}
          onCardBusyChange={setCardBusy}
        />
      </DialogContent>
    </Dialog>
  );
}

function PaymentForm({
  total,
  customer,
  submitting,
  error,
  onSubmit,
  onCancel,
  card,
  onCardBusyChange,
  offline = false,
}: PaymentProps) {
  const t = useT();
  const primaryMethods = offline
    ? PRIMARY_METHODS.filter((m) => !ONLINE_ONLY.has(m))
    : PRIMARY_METHODS;
  const otherMethods = offline ? OTHER_METHODS.filter((m) => !ONLINE_ONLY.has(m)) : OTHER_METHODS;
  const tDynamic = useTDynamic();
  const methodLabel = (m: PaymentMethod) => tDynamic(`pos.payment.${m}`, paymentMethodLabel(m));
  const totalCents = toCents(total);
  const [rows, setRows] = useState<Row[]>([{ method: "CASH", amount: total, reference: "" }]);
  const [touched, setTouched] = useState(false);
  /** Set while the card step is shown: what goes on the card, and the rest. */
  const [cardStep, setCardStep] = useState<{ amount: string; others: Tender[] } | null>(null);
  /** How the card is charged when both ways are available. */
  const [cardVia, setCardVia] = useState<"web" | "tap">(card?.web ? "web" : "tap");
  const via = card?.web && card.tap ? cardVia : card?.web ? "web" : "tap";
  const cardRows = card ? rows.filter((r) => r.method === "CARD").length : 0;
  const cardBusyChange = useCallback((b: boolean) => onCardBusyChange?.(b), [onCardBusyChange]);

  const check = useMemo(
    () => validateTenders(rows, totalCents, customer, t),
    [rows, totalCents, customer, t],
  );
  const quick = quickCashAmounts(totalCents);
  const single = rows.length === 1;

  const setRow = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function addRow(method: PaymentMethod) {
    const remaining = Math.max(totalCents - sumCents(rows.map((r) => r.amount)), 0);
    setRows((rs) => [
      ...rs,
      { method, amount: remaining ? fromCents(remaining) : "", reference: "" },
    ]);
  }

  function pickMethod(method: PaymentMethod) {
    if (single) setRows([{ method, amount: total, reference: rows[0].reference }]);
    else addRow(method);
  }

  const needsConnection = offline && rows.some((r) => ONLINE_ONLY.has(r.method));

  function submit() {
    setTouched(true);
    if (!check.valid || submitting || cardRows > 1 || needsConnection) return;
    const tenders: Tender[] = rows.map((r) => ({
      method: r.method,
      amount: fromCents(toCents(r.amount)),
      ...(r.reference.trim() ? { reference: r.reference.trim() } : {}),
    }));
    const cardTender = card ? tenders.find((t) => t.method === "CARD") : undefined;
    if (cardTender) {
      // Pay by card: charged through the gateway's secure card form.
      setCardStep({ amount: cardTender.amount, others: tenders.filter((t) => t !== cardTender) });
      return;
    }
    onSubmit(tenders);
  }

  if (card && cardStep && via === "tap") {
    return (
      <TapCheckout
        amount={cardStep.amount}
        otherTenders={cardStep.others}
        saleContext={card.saleContext}
        onPaid={card.onPaid}
        onBack={() => setCardStep(null)}
        onBusyChange={cardBusyChange}
      />
    );
  }

  if (card && cardStep) {
    return (
      <CardCheckout
        amount={cardStep.amount}
        otherTenders={cardStep.others}
        saleContext={card.saleContext}
        onPaid={card.onPaid}
        onBack={() => setCardStep(null)}
        onBusyChange={cardBusyChange}
      />
    );
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="space-y-5"
    >
      <div className="rounded-xl bg-muted/60 p-4 text-center">
        <p className="text-sm text-muted-foreground">{t("pos.payment.amountDue")}</p>
        <p className="text-4xl font-bold tracking-tight tabular-nums">{formatMoney(total)}</p>
      </div>

      {offline && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          Offline: this sale is saved on this device and sent to the server when the connection
          returns. Cards are taken on the shop&apos;s card terminal; customer credit is unavailable.
        </p>
      )}

      <div
        className={cn("grid gap-2", primaryMethods.length === 4 ? "grid-cols-4" : "grid-cols-3")}
        role="group"
        aria-label={t("pos.payment.method")}
      >
        {primaryMethods.map((m) => {
          const Icon = METHOD_ICONS[m];
          const selected = single && rows[0].method === m;
          return (
            <Button
              key={m}
              type="button"
              variant={selected ? "default" : "outline"}
              className="h-auto flex-col gap-1 py-2.5 text-xs"
              aria-pressed={selected}
              onClick={() => pickMethod(m)}
            >
              <Icon className="size-5" />
              {methodLabel(m)}
            </Button>
          );
        })}
      </div>

      <div className="space-y-3">
        {rows.map((row, i) => {
          const Icon = METHOD_ICONS[row.method];
          const err = touched ? check.rowErrors[i] : undefined;
          return (
            <div key={i} className="space-y-2 rounded-lg border p-3">
              <div className="flex items-end gap-2">
                <Field className="flex-1">
                  <FieldLabel htmlFor={`method-${i}`} className="sr-only">
                    {t("pos.payment.methodShort")}
                  </FieldLabel>
                  <Select
                    value={row.method}
                    onValueChange={(v) => setRow(i, { method: v as PaymentMethod })}
                  >
                    <SelectTrigger id={`method-${i}`} className="w-full">
                      <Icon className="text-muted-foreground" />
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[...primaryMethods, ...otherMethods].map((m) => (
                        <SelectItem
                          key={m}
                          value={m}
                          disabled={m === "CUSTOMER_CREDIT" && !customer}
                        >
                          {methodLabel(m)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field className="w-36">
                  <FieldLabel htmlFor={`amount-${i}`} className="sr-only">
                    {t("pos.payment.amount")}
                  </FieldLabel>
                  <Input
                    id={`amount-${i}`}
                    value={row.amount}
                    inputMode="decimal"
                    className="text-right text-base tabular-nums"
                    autoFocus={i === 0}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      AMOUNT.test(e.target.value) && setRow(i, { amount: e.target.value })
                    }
                    aria-invalid={Boolean(err)}
                  />
                </Field>
                {!single && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("pos.payment.removeRow")}
                    onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
              {row.method === "CARD" && card && (
                <div className="space-y-1.5">
                  {card.web && card.tap && (
                    <div
                      className="inline-flex rounded-md border p-0.5"
                      role="radiogroup"
                      aria-label="How to charge the card"
                    >
                      {(
                        [
                          ["web", "Card form", CreditCard],
                          ["tap", "Phone tap", Smartphone],
                        ] as const
                      ).map(([value, label, Icon]) => (
                        <Button
                          key={value}
                          type="button"
                          size="sm"
                          role="radio"
                          aria-checked={via === value}
                          variant={via === value ? "secondary" : "ghost"}
                          className="h-7"
                          onClick={() => setCardVia(value)}
                        >
                          <Icon /> {label}
                        </Button>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {via === "tap"
                      ? "Charged on the next step: the customer taps their card on the phone."
                      : "Charged on the next step with the secure card form."}
                  </p>
                </div>
              )}
              {row.method === "CARD" && !card && offline && (
                <p className="text-xs text-muted-foreground">
                  Offline: charge the card on the shop&apos;s card terminal, then type its approval
                  code. No code yet? Leave it empty and add it later under Sync: the sale waits
                  until then.
                </p>
              )}
              {(REFERENCE_REQUIRED.has(row.method) ||
                (row.method === "CARD" && !card) ||
                row.method === "CHEQUE") && (
                <Input
                  value={row.reference}
                  placeholder={
                    row.method === "MOBILE_MONEY"
                      ? t("pos.payment.txId")
                      : row.method === "CHEQUE"
                        ? t("pos.payment.chequeNo")
                        : row.method === "CARD" && offline
                          ? "Terminal approval code"
                          : t("pos.payment.reference")
                  }
                  aria-label={t("pos.payment.referenceAria")}
                  maxLength={100}
                  onChange={(e) => setRow(i, { reference: e.target.value })}
                />
              )}
              {row.method === "CASH" && single && quick.length > 1 && (
                <div className="flex flex-wrap gap-1.5" aria-label={t("pos.payment.quick")}>
                  {quick.map((c) => (
                    <Button
                      key={c}
                      type="button"
                      size="sm"
                      variant={toCents(row.amount) === c ? "secondary" : "outline"}
                      onClick={() => setRow(i, { amount: fromCents(c) })}
                    >
                      {c === totalCents ? t("pos.payment.exact") : formatMoney(fromCents(c))}
                    </Button>
                  ))}
                </div>
              )}
              {err && <FieldError>{err}</FieldError>}
            </div>
          );
        })}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => addRow(rows[0].method === "CASH" ? "MOBILE_MONEY" : "CASH")}
        >
          <Plus /> {t("pos.payment.split")}
        </Button>
      </div>

      <dl className="space-y-1.5 rounded-lg border p-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">{t("pos.payment.paid")}</dt>
          <dd className="tabular-nums">{formatMoney(fromCents(check.paid))}</dd>
        </div>
        {check.remaining > 0 ? (
          <div className="flex justify-between font-semibold text-destructive">
            <dt>{t("pos.payment.remaining")}</dt>
            <dd className="tabular-nums">{formatMoney(fromCents(check.remaining))}</dd>
          </div>
        ) : (
          <div
            className={cn(
              "flex justify-between text-lg font-semibold",
              check.change > 0 && "text-primary",
            )}
          >
            <dt>{t("pos.payment.change")}</dt>
            <dd className="tabular-nums">{formatMoney(fromCents(check.change))}</dd>
          </div>
        )}
      </dl>

      <FormAlert
        message={
          error ??
          (needsConnection
            ? "Customer credit needs a connection. Choose another payment method."
            : null) ??
          (cardRows > 1 ? "Use one card per sale; pay the rest with another method." : null) ??
          (touched ? check.formError : null)
        }
      />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          {t("pos.cancel")}
        </Button>
        <Button
          type="submit"
          size="lg"
          disabled={submitting || (touched && !check.valid)}
          className="min-w-44"
        >
          {submitting ? <Spinner aria-hidden="true" /> : null}
          {submitting
            ? t("pos.payment.completing")
            : cardRows > 0
              ? via === "tap"
                ? "Pay by card (phone tap)"
                : "Pay by card"
              : offline
                ? "Save offline sale"
                : t("pos.payment.complete")}
          {!submitting && (
            <Kbd className="ml-1 bg-primary-foreground/20 text-primary-foreground">Enter</Kbd>
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}
