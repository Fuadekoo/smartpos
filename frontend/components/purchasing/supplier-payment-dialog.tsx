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
  purchasesApi,
  SUPPLIER_PAYMENT_METHODS,
  type SupplierPaymentInput,
  suppliersApi,
} from "@/lib/api/purchasing";
import { businessToday, timeZoneOffset } from "@/lib/dates";
import { CURRENCY, formatMoney, paymentMethodLabel } from "@/lib/format";
import { applyApiError } from "@/lib/forms";

const NEEDS_REFERENCE = ["BANK_TRANSFER", "CHEQUE"];

const schema = z
  .object({
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount like 1500 or 1500.50")
      .refine((v) => Number(v) > 0, "Amount must be greater than zero"),
    method: z.enum(SUPPLIER_PAYMENT_METHODS),
    reference: z.string().trim().max(100, "At most 100 characters"),
    purchaseId: z.string(),
    paidAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date")
      .refine((v) => v <= businessToday(), "Payment date can't be in the future"),
    note: z.string().trim().max(500, "At most 500 characters"),
  })
  .refine((v) => !NEEDS_REFERENCE.includes(v.method) || Boolean(v.reference), {
    path: ["reference"],
    message: "Enter the transfer or cheque number",
  });
type Values = z.infer<typeof schema>;
const FIELDS = ["amount", "method", "reference", "purchaseId", "paidAt", "note"] as const;

/** A purchase the payment may be applied to. */
export interface PayablePurchase {
  id: string;
  purchaseNumber: string;
  amountDue: string;
}

/**
 * Records a payment to a supplier, optionally against one purchase. Cash
 * payments come out of the payer's open cash shift.
 */
export function SupplierPaymentDialog({
  open,
  onOpenChange,
  supplier,
  purchase,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supplier: { id: string; name: string; currentBalance?: string };
  /** Pay against this purchase only (from the purchase page). */
  purchase?: PayablePurchase;
}) {
  const queryClient = useQueryClient();
  const { branchId } = useActiveBranch();
  const [formError, setFormError] = useState<string | null>(null);

  const initial: Values = {
    amount: purchase && Number(purchase.amountDue) > 0 ? purchase.amountDue : "",
    method: "BANK_TRANSFER",
    reference: "",
    purchaseId: purchase?.id ?? "none",
    paidAt: businessToday(),
    note: "",
  };
  const form = useForm<Values>({ resolver: zodResolver(schema), values: initial });
  const [method, purchaseId] = useWatch({ control: form.control, name: ["method", "purchaseId"] });

  // Purchases the payment can be applied to (not drafts or cancelled).
  const purchases = useQuery({
    queryKey: ["purchases", "payable", supplier.id],
    queryFn: async () =>
      (await purchasesApi.list({ supplierId: supplier.id })).items.filter(
        (p) => !["DRAFT", "CANCELLED"].includes(p.status) && p.paymentStatus !== "PAID",
      ),
    enabled: open && !purchase,
  });

  const pay = useMutation({
    mutationFn: (v: Values) => {
      const body: SupplierPaymentInput = {
        amount: v.amount,
        method: v.method,
        ...(v.reference ? { reference: v.reference } : {}),
        ...(branchId ? { branchId } : {}),
        ...(v.purchaseId !== "none" ? { purchaseId: v.purchaseId } : {}),
        // Midday in business time, so the date never shifts across time zones.
        ...(v.paidAt !== businessToday()
          ? { paidAt: `${v.paidAt}T12:00:00.000${timeZoneOffset(v.paidAt)}` }
          : {}),
        note: v.note || null,
      };
      return suppliersApi.pay(supplier.id, body);
    },
    meta: { silent: true },
    onSuccess: (p) => {
      void queryClient.invalidateQueries({ queryKey: ["supplier", supplier.id] });
      void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      void queryClient.invalidateQueries({ queryKey: ["supplier-payments", supplier.id] });
      void queryClient.invalidateQueries({ queryKey: ["supplier-statement", supplier.id] });
      void queryClient.invalidateQueries({ queryKey: ["purchases"] });
      if (p.purchase) void queryClient.invalidateQueries({ queryKey: ["purchase", p.purchase.id] });
      void queryClient.invalidateQueries({ queryKey: ["cash-shifts"] });
      toast.success(`Payment ${p.paymentNumber} recorded`, {
        description: `${formatMoney(p.amount)} to ${supplier.name}`,
      });
      onOpenChange(false);
    },
    onError: (e) => setFormError(applyApiError(e, form.setError, FIELDS)),
  });

  const selected = purchase ?? purchases.data?.find((p) => p.id === purchaseId);
  const purchaseOptions = [
    { value: "none", label: "General payment (on account)" },
    ...(purchases.data ?? []).map((p) => ({
      value: p.id,
      label: `${p.purchaseNumber} · ${formatMoney(p.amountDue)} due`,
    })),
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (pay.isPending) return;
        if (!o) {
          setFormError(null);
          form.reset(initial);
        }
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pay {supplier.name}</DialogTitle>
          <DialogDescription>
            {purchase
              ? `Applied to purchase ${purchase.purchaseNumber}.`
              : supplier.currentBalance !== undefined
                ? `Current balance owed: ${formatMoney(supplier.currentBalance)}.`
                : "Reduces what you owe this supplier."}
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
                inputMode="decimal"
                prefix={CURRENCY.symbol}
                placeholder="0.00"
                autoFocus
                description={
                  selected && Number(selected.amountDue) > 0
                    ? `${formatMoney(selected.amountDue)} due on ${selected.purchaseNumber}`
                    : undefined
                }
              />
              <SelectField
                control={form.control}
                name="method"
                label="Method"
                options={SUPPLIER_PAYMENT_METHODS.map((m) => ({
                  value: m,
                  label: paymentMethodLabel(m),
                }))}
                description={
                  method === "CASH" ? "Taken from your open cash shift, if any." : undefined
                }
              />
              <TextField
                control={form.control}
                name="reference"
                label={NEEDS_REFERENCE.includes(method) ? "Reference" : "Reference (optional)"}
                placeholder={method === "CHEQUE" ? "Cheque number" : "Transaction ID"}
                maxLength={100}
              />
              <TextField control={form.control} name="paidAt" label="Paid on" type="date" />
              {!purchase && (
                <SelectField
                  control={form.control}
                  name="purchaseId"
                  label="Apply to"
                  className="sm:col-span-2"
                  options={purchaseOptions}
                  placeholder={purchases.isPending ? "Loading purchases…" : undefined}
                  description="Applying to a purchase updates its payment status."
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
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pay.isPending}>
              {pay.isPending && <Spinner aria-hidden="true" />}
              Record payment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
