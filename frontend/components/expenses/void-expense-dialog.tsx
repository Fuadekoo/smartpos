"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import { type Expense, expensesApi } from "@/lib/api/expenses";
import { formatMoney } from "@/lib/format";

/** Voids an expense with a reason. Cash taken from a still-open drawer is put back. */
export function VoidExpenseDialog({
  expense,
  onOpenChange,
  onVoided,
}: {
  /** The expense to void; null closes the dialog. */
  expense: Expense | null;
  onOpenChange: (open: boolean) => void;
  onVoided?: (expense: Expense) => void;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonError = reason.trim().length < 3 ? "Give a reason of at least 3 characters" : null;

  const voidExpense = useMutation({
    mutationFn: (e: Expense) => expensesApi.void(e.id, reason.trim()),
    meta: { silent: true },
    onSuccess: (voided) => {
      void queryClient.invalidateQueries({ queryKey: ["expenses"] });
      void queryClient.invalidateQueries({ queryKey: ["expense-categories"] });
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      if (voided.paidFromCashDrawer)
        void queryClient.invalidateQueries({ queryKey: ["cash-shifts"] });
      toast.success(`Expense ${voided.expenseNumber} voided`);
      onVoided?.(voided);
      close();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function close() {
    setReason("");
    setTouched(false);
    setError(null);
    onOpenChange(false);
  }

  return (
    <AlertDialog
      open={expense !== null}
      onOpenChange={(o) => !o && !voidExpense.isPending && close()}
    >
      <AlertDialogContent>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (expense && !reasonError) voidExpense.mutate(expense);
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Void expense {expense?.expenseNumber}?</AlertDialogTitle>
            <AlertDialogDescription>
              The {formatMoney(expense?.amount)} expense stops counting in totals and reports.
              {expense?.paidFromCashDrawer &&
                " If its cash shift is still open, the cash is put back in the drawer."}{" "}
              This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <FormAlert message={error} />
          <Field data-invalid={touched && Boolean(reasonError)}>
            <FieldLabel htmlFor="void-expense-reason">Reason</FieldLabel>
            <Textarea
              id="void-expense-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="e.g. Entered twice"
              aria-invalid={touched && Boolean(reasonError)}
              autoFocus
            />
            <FieldDescription>Recorded in the audit log.</FieldDescription>
            {touched && reasonError && <FieldError>{reasonError}</FieldError>}
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={voidExpense.isPending}>
              Keep expense
            </AlertDialogCancel>
            <Button type="submit" variant="destructive" disabled={voidExpense.isPending}>
              {voidExpense.isPending && <Spinner aria-hidden="true" />}
              Void expense
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
