"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { SelectField, TextField } from "@/components/forms/fields";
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
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useActiveBranch } from "@/hooks/use-active-branch";
import {
  CUSTOMER_PAYMENT_METHODS,
  type Customer,
  type CustomerPaymentInput,
  customersApi,
  REFERENCE_REQUIRED,
} from "@/lib/api/customers";
import { CURRENCY, formatMoney, paymentMethodLabel } from "@/lib/format";
import { applyApiError } from "@/lib/forms";
import { toCents } from "@/lib/money";

const OLDEST_FIRST = "oldest";

const schema = z
  .object({
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 500 or 500.50")
      .refine((v) => Number(v) > 0, "Amount must be greater than zero"),
    method: z.enum(CUSTOMER_PAYMENT_METHODS),
    reference: z.string().trim().max(100),
    provider: z.string().trim().max(50),
    saleId: z.string(),
    branchId: z.string(),
    note: z.string().trim().max(500),
  })
  .refine((v) => !REFERENCE_REQUIRED.includes(v.method) || v.reference.length > 0, {
    path: ["reference"],
    message: "A transaction reference is required for this payment method",
  });
type Values = z.infer<typeof schema>;
const FIELDS: Array<keyof Values> = [
  "amount",
  "method",
  "reference",
  "provider",
  "saleId",
  "branchId",
  "note",
];

/**
 * Receives money from a customer. It is applied to one chosen sale, or to the
 * oldest unpaid credit sales first; anything left over stays as store credit.
 */
export function CustomerPaymentDialog({
  customer,
  open,
  onOpenChange,
}: {
  customer: Customer;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { branchId: activeBranchId, branches } = useActiveBranch();
  const [formError, setFormError] = useState<string | null>(null);
  const owed = Math.max(toCents(customer.currentBalance), 0);
  const defaultBranch = activeBranchId ?? branches[0]?.id ?? "";

  const empty: Values = {
    amount: owed > 0 ? customer.currentBalance : "",
    method: "CASH",
    reference: "",
    provider: "",
    saleId: OLDEST_FIRST,
    branchId: defaultBranch,
    note: "",
  };
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: empty,
    resetOptions: { keepDirtyValues: true },
  });
  const [method, saleId, amount] = useWatch({
    control: form.control,
    name: ["method", "saleId", "amount"],
  });

  // Unpaid credit sales the payment can be applied to.
  const outstanding = useQuery({
    queryKey: ["customer", customer.id, "sales", "outstanding"],
    queryFn: async () =>
      (await customersApi.sales(customer.id, { limit: 100 })).items.filter(
        (s) =>
          toCents(s.amountDue) > 0 &&
          (s.status === "COMPLETED" || s.status === "PARTIALLY_RETURNED"),
      ),
    enabled: open,
  });
  const chosenSale = outstanding.data?.find((s) => s.id === saleId);

  const pay = useMutation({
    mutationFn: (v: Values) => {
      const body: CustomerPaymentInput = {
        amount: v.amount,
        method: v.method,
        ...(v.reference ? { reference: v.reference } : {}),
        ...(v.provider ? { provider: v.provider } : {}),
        ...(v.saleId !== OLDEST_FIRST ? { saleId: v.saleId } : {}),
        ...(v.branchId ? { branchId: v.branchId } : {}),
        ...(v.note ? { note: v.note } : {}),
      };
      return customersApi.createPayment(customer.id, body);
    },
    meta: { silent: true },
    onSuccess: (payment) => {
      void queryClient.invalidateQueries({ queryKey: ["customer", customer.id] });
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["sale"] });
      void queryClient.invalidateQueries({ queryKey: ["cash-shifts"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["pos", "customers"] });
      const applied = payment.appliedTo.map((a) => a.invoiceNumber).join(", ");
      toast.success(`${formatMoney(payment.amount)} received · ${payment.paymentNumber}`, {
        description: [
          applied ? `Applied to ${applied}` : null,
          toCents(payment.unapplied) > 0
            ? `${formatMoney(payment.unapplied)} kept as store credit`
            : null,
        ]
          .filter(Boolean)
          .join(". "),
      });
      close();
    },
    onError: (e) => setFormError(applyApiError(e, form.setError, FIELDS)),
  });

  function close() {
    setFormError(null);
    form.reset(empty);
    onOpenChange(false);
  }

  const amountCents = toCents(amount);
  const limitCents = chosenSale ? toCents(chosenSale.amountDue) : owed;
  const creditLeft = !chosenSale && amountCents > owed && owed >= 0 ? amountCents - owed : 0;

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : !pay.isPending && close())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Receive payment</DialogTitle>
          <DialogDescription>
            {customer.name} currently owes{" "}
            {formatMoney(Math.max(Number(customer.currentBalance), 0))}.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-5"
          onSubmit={form.handleSubmit((v) => {
            setFormError(null);
            pay.mutate(v);
          })}
        >
          <FormAlert message={formError} />
          <fieldset disabled={pay.isPending}>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="amount"
                label="Amount"
                prefix={CURRENCY.symbol}
                inputMode="decimal"
                autoFocus
                description={
                  chosenSale && amountCents > limitCents
                    ? `This sale has ${formatMoney(chosenSale.amountDue)} due.`
                    : creditLeft > 0
                      ? `${formatMoney(creditLeft / 100)} more than owed stays as store credit.`
                      : undefined
                }
              />
              <SelectField
                control={form.control}
                name="method"
                label="Method"
                options={CUSTOMER_PAYMENT_METHODS.map((m) => ({
                  value: m,
                  label: paymentMethodLabel(m),
                }))}
              />
              <TextField
                control={form.control}
                name="reference"
                label={REFERENCE_REQUIRED.includes(method) ? "Reference" : "Reference (optional)"}
                maxLength={100}
                placeholder="Transaction or cheque number"
              />
              {(method === "MOBILE_MONEY" || method === "CARD" || method === "BANK_TRANSFER") && (
                <TextField
                  control={form.control}
                  name="provider"
                  label="Provider (optional)"
                  maxLength={50}
                  placeholder={method === "MOBILE_MONEY" ? "e.g. telebirr" : "e.g. CBE"}
                />
              )}
              <SelectField
                control={form.control}
                name="saleId"
                label="Apply to"
                className="sm:col-span-2"
                placeholder={outstanding.isPending ? "Loading…" : undefined}
                options={[
                  { value: OLDEST_FIRST, label: "Oldest unpaid sales first" },
                  ...(outstanding.data ?? []).map((s) => ({
                    value: s.id,
                    label: `${s.invoiceNumber ?? s.receiptNumber ?? "Sale"} · ${formatMoney(s.amountDue)} due`,
                  })),
                ]}
                description={
                  outstanding.data && outstanding.data.length === 0
                    ? "No unpaid sales: the whole amount is kept as store credit."
                    : undefined
                }
              />
              {branches.length > 1 && (
                <SelectField
                  control={form.control}
                  name="branchId"
                  label="Received at"
                  className="sm:col-span-2"
                  options={branches.map((b) => ({ value: b.id, label: b.name }))}
                  description={
                    method === "CASH" ? "Cash goes into your open shift at this branch." : undefined
                  }
                />
              )}
              <TextField
                control={form.control}
                name="note"
                label="Note (optional)"
                multiline
                maxLength={500}
                className="sm:col-span-2"
              />
            </FieldGroup>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={pay.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pay.isPending}>
              {pay.isPending && <Spinner aria-hidden="true" />}
              Receive {amountCents > 0 ? formatMoney(amountCents / 100) : "payment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
