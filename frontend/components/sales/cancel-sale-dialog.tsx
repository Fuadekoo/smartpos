"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import {
  SupervisorFields,
  supervisorPayload,
  type SupervisorValue,
} from "@/components/forms/supervisor-fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import type { Sale } from "@/lib/api/pos";
import { salesApi } from "@/lib/api/sales";
import { formatMoney } from "@/lib/format";
import { usePermission } from "@/stores/auth-store";

/** Cancels a whole sale: stock goes back, payments are refunded. */
export function CancelSaleDialog({
  sale,
  open,
  onOpenChange,
}: {
  sale: Sale;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const canCancel = usePermission("sales:cancel");
  const [reason, setReason] = useState("");
  const [supervisor, setSupervisor] = useState<SupervisorValue>({ identifier: "", password: "" });
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reasonError = reason.trim().length < 3 ? "Give a reason of at least 3 characters" : null;
  const supervisorMissing = !canCancel && (!supervisor.identifier.trim() || !supervisor.password);

  const cancel = useMutation({
    mutationFn: () =>
      salesApi.cancel(sale.id, reason.trim(), supervisorPayload(!canCancel, supervisor)),
    meta: { silent: true },
    onSuccess: (updated) => {
      queryClient.setQueryData(["sale", sale.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success(`Sale ${sale.receiptNumber ?? ""} cancelled`);
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !cancel.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel sale</DialogTitle>
          <DialogDescription>
            The {formatMoney(sale.totals.grandTotal)} sale is voided, its stock goes back on the
            shelf and payments are refunded. This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (!reasonError && !supervisorMissing) cancel.mutate();
          }}
        >
          <FormAlert message={error} />
          <Field data-invalid={touched && Boolean(reasonError)}>
            <FieldLabel htmlFor="cancel-reason">Reason</FieldLabel>
            <Textarea
              id="cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="e.g. Rung up on the wrong customer"
              aria-invalid={touched && Boolean(reasonError)}
              autoFocus
            />
            <FieldDescription>Recorded in the audit log.</FieldDescription>
            {touched && reasonError && <FieldError>{reasonError}</FieldError>}
          </Field>
          {!canCancel && (
            <SupervisorFields value={supervisor} onChange={setSupervisor} action="cancel sales" />
          )}
          {touched && supervisorMissing && (
            <FieldError>Enter the supervisor&apos;s sign-in details.</FieldError>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Keep sale
            </Button>
            <Button type="submit" variant="destructive" disabled={cancel.isPending}>
              {cancel.isPending && <Spinner aria-hidden="true" />}
              Cancel sale
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
