"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { SelectField, SwitchField, TextField } from "@/components/forms/fields";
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
  type CreateExpenseInput,
  EXPENSE_METHODS,
  type Expense,
  expensesApi,
  type UpdateExpenseInput,
} from "@/lib/api/expenses";
import { businessToday } from "@/lib/dates";
import { CURRENCY, formatMoney, paymentMethodLabel } from "@/lib/format";
import { applyApiError } from "@/lib/forms";
import { toCents } from "@/lib/money";

const money = /^\d{1,12}(\.\d{1,2})?$/;

const schema = z
  .object({
    branchId: z.string(),
    categoryId: z.string().min(1, "Choose a category"),
    amount: z
      .string()
      .trim()
      .regex(money, "Enter an amount like 1200 or 1200.50")
      .refine((v) => Number(v) > 0, "Amount must be greater than zero"),
    taxAmount: z
      .string()
      .trim()
      .refine((v) => v === "" || money.test(v), "Enter an amount like 120 or 120.50"),
    paymentMethod: z.enum(EXPENSE_METHODS),
    reference: z.string().trim().max(100),
    payee: z.string().trim().max(200),
    description: z.string().trim().min(1, "Describe what was paid for").max(1000),
    expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date it was paid"),
    receiptUrl: z.union([
      z.literal(""),
      z.url({ protocol: /^https?$/, error: "Enter a full http(s) address" }).max(500),
    ]),
    paidFromCashDrawer: z.boolean(),
  })
  .refine((v) => !v.taxAmount || toCents(v.taxAmount) <= toCents(v.amount), {
    path: ["taxAmount"],
    message: "Tax can't be more than the amount",
  })
  .refine((v) => !v.paidFromCashDrawer || v.paymentMethod === "CASH", {
    path: ["paidFromCashDrawer"],
    message: "Only cash expenses can be paid from the cash drawer",
  });
type Values = z.infer<typeof schema>;
const FIELDS = [
  "branchId",
  "categoryId",
  "amount",
  "taxAmount",
  "paymentMethod",
  "reference",
  "payee",
  "description",
  "expenseDate",
  "receiptUrl",
  "paidFromCashDrawer",
] as const satisfies ReadonlyArray<keyof Values>;
/** Fields that can still be changed after an expense is recorded. */
const EDITABLE = [
  "categoryId",
  "reference",
  "payee",
  "description",
  "expenseDate",
  "receiptUrl",
] as const;

function toValues(e: Expense): Values {
  return {
    branchId: e.branch.id,
    categoryId: e.category.id,
    amount: e.amount,
    taxAmount: toCents(e.taxAmount) > 0 ? e.taxAmount : "",
    paymentMethod: e.paymentMethod,
    reference: e.reference ?? "",
    payee: e.payee ?? "",
    description: e.description,
    expenseDate: e.expenseDate,
    receiptUrl: e.receiptUrl ?? "",
    paidFromCashDrawer: e.paidFromCashDrawer,
  };
}

/** Record a new expense, or edit the descriptive fields of an existing one. */
export function ExpenseFormDialog({
  expense,
  open,
  onOpenChange,
  onSaved,
}: {
  expense?: Expense;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (expense: Expense) => void;
}) {
  const queryClient = useQueryClient();
  const { branchId: activeBranchId, branches } = useActiveBranch();
  const [formError, setFormError] = useState<string | null>(null);
  const editing = Boolean(expense);

  const categories = useQuery({
    queryKey: ["expense-categories"],
    queryFn: () => expensesApi.categories(),
    enabled: open,
    staleTime: 60_000,
  });

  const empty: Values = {
    branchId: activeBranchId ?? branches[0]?.id ?? "",
    categoryId: "",
    amount: "",
    taxAmount: "",
    paymentMethod: "CASH",
    reference: "",
    payee: "",
    description: "",
    expenseDate: businessToday(),
    receiptUrl: "",
    paidFromCashDrawer: false,
  };
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: expense ? toValues(expense) : empty,
    resetOptions: { keepDirtyValues: true },
  });
  // formState is a lazy proxy: read during render so react-hook-form tracks these for the save handler.
  const { isDirty, dirtyFields } = form.formState;
  const [paymentMethod, amount] = useWatch({
    control: form.control,
    name: ["paymentMethod", "amount"],
  });

  const save = useMutation({
    mutationFn: (v: Values) => {
      if (expense) {
        const dirty = dirtyFields;
        const body: UpdateExpenseInput = {};
        for (const key of EDITABLE) {
          if (!dirty[key]) continue;
          const value = v[key].trim();
          if (key === "categoryId" || key === "description" || key === "expenseDate")
            body[key] = value;
          else body[key] = value || null;
        }
        return expensesApi.update(expense.id, body);
      }
      const body: CreateExpenseInput = {
        categoryId: v.categoryId,
        amount: v.amount,
        paymentMethod: v.paymentMethod,
        description: v.description,
        expenseDate: v.expenseDate,
        paidFromCashDrawer: v.paymentMethod === "CASH" && v.paidFromCashDrawer,
        ...(v.branchId ? { branchId: v.branchId } : {}),
        ...(v.taxAmount ? { taxAmount: v.taxAmount } : {}),
        ...(v.reference ? { reference: v.reference } : {}),
        ...(v.payee ? { payee: v.payee } : {}),
        ...(v.receiptUrl ? { receiptUrl: v.receiptUrl } : {}),
      };
      return expensesApi.create(body);
    },
    meta: { silent: true },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["expenses"] });
      void queryClient.invalidateQueries({ queryKey: ["expense-categories"] });
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      if (saved.paidFromCashDrawer)
        void queryClient.invalidateQueries({ queryKey: ["cash-shifts"] });
      toast.success(
        editing
          ? `Expense ${saved.expenseNumber} saved`
          : `${formatMoney(saved.amount)} expense recorded`,
        {
          description: editing
            ? undefined
            : `${saved.expenseNumber} · ${saved.category.name}${
                saved.paidFromCashDrawer ? " · taken from your cash drawer" : ""
              }`,
        },
      );
      onSaved?.(saved);
      close();
    },
    onError: (e) => setFormError(applyApiError(e, form.setError, FIELDS)),
  });

  function close() {
    setFormError(null);
    form.reset(expense ? toValues(expense) : empty);
    onOpenChange(false);
  }

  const submit = form.handleSubmit((values) => {
    setFormError(null);
    if (editing && !isDirty) {
      toast.info("No changes to save");
      return;
    }
    save.mutate(values);
  });

  const categoryOptions = (categories.data ?? [])
    .filter((c) => c.isActive || c.id === expense?.category.id)
    .map((c) => ({ value: c.id, label: c.name, disabled: !c.isActive }));
  const noCategories = categories.isSuccess && categoryOptions.length === 0;

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : !save.isPending && close())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit expense" : "Record expense"}</DialogTitle>
          <DialogDescription>
            {expense
              ? `${expense.expenseNumber}. Amount and payment method can't be changed: void it and record it again instead.`
              : "Rent, utilities, transport, repairs and other running costs."}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="space-y-5">
          <FormAlert
            message={
              formError ??
              (noCategories ? "Add an expense category first (Categories button)." : null)
            }
          />
          <fieldset disabled={save.isPending}>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="categoryId"
                label="Category"
                options={categoryOptions}
                placeholder={categories.isPending ? "Loading…" : "Choose a category"}
              />
              <TextField control={form.control} name="expenseDate" label="Date paid" type="date" />
              <TextField
                control={form.control}
                name="amount"
                label="Amount"
                prefix={CURRENCY.symbol}
                inputMode="decimal"
                disabled={editing}
                autoFocus={!editing}
                description={editing ? undefined : "Total paid, including any tax."}
              />
              <TextField
                control={form.control}
                name="taxAmount"
                label="Tax included (optional)"
                prefix={CURRENCY.symbol}
                inputMode="decimal"
                placeholder="0.00"
                disabled={editing}
                description={editing ? undefined : "Recoverable VAT on the receipt."}
              />
              <SelectField
                control={form.control}
                name="paymentMethod"
                label="Paid by"
                disabled={editing}
                options={EXPENSE_METHODS.map((m) => ({ value: m, label: paymentMethodLabel(m) }))}
              />
              <TextField
                control={form.control}
                name="reference"
                label="Reference (optional)"
                maxLength={100}
                placeholder="Receipt, invoice or transfer number"
              />
              <TextField
                control={form.control}
                name="payee"
                label="Paid to (optional)"
                maxLength={200}
                placeholder="e.g. Ethio Telecom"
              />
              {!editing && branches.length > 1 && (
                <SelectField
                  control={form.control}
                  name="branchId"
                  label="Branch"
                  options={branches.map((b) => ({ value: b.id, label: b.name }))}
                />
              )}
              <TextField
                control={form.control}
                name="description"
                label="Description"
                multiline
                maxLength={1000}
                placeholder="What was this for?"
                className="sm:col-span-2"
              />
              <TextField
                control={form.control}
                name="receiptUrl"
                label="Receipt link (optional)"
                type="url"
                placeholder="https://…"
                className="sm:col-span-2"
              />
              {!editing && paymentMethod === "CASH" && (
                <SwitchField
                  control={form.control}
                  name="paidFromCashDrawer"
                  label="Paid from my cash drawer"
                  description={`Takes ${
                    toCents(amount) > 0 ? formatMoney(amount) : "the amount"
                  } out of your open cash shift so the drawer still balances.`}
                  className="sm:col-span-2"
                />
              )}
            </FieldGroup>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || noCategories}>
              {save.isPending && <Spinner aria-hidden="true" />}
              {editing ? "Save changes" : "Record expense"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
