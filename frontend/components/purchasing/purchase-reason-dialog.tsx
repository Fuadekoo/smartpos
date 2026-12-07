"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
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
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import { type Purchase, purchasesApi } from "@/lib/api/purchasing";

const COPY = {
  cancel: {
    title: "Cancel purchase order",
    description:
      "Nothing has been received or paid on this order. Cancelling it tells everyone it won't be delivered. This can't be undone.",
    placeholder: "e.g. Supplier is out of stock",
    confirm: "Cancel order",
    keep: "Keep order",
    done: "cancelled",
  },
  close: {
    title: "Close purchase order",
    description:
      "Part of this order was delivered. Closing it means the rest won't come: you only owe for what was received. This can't be undone.",
    placeholder: "e.g. Supplier can't deliver the remaining items",
    confirm: "Close order",
    keep: "Keep open",
    done: "closed",
  },
} as const;

/** Cancel an unreceived order, or close a partially received one, with a reason. */
export function PurchaseReasonDialog({
  purchase,
  action,
  open,
  onOpenChange,
}: {
  purchase: Purchase;
  action: "cancel" | "close";
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const copy = COPY[action];
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonError = reason.trim().length < 3 ? "Give a reason of at least 3 characters" : null;

  const run = useMutation({
    mutationFn: () =>
      action === "cancel"
        ? purchasesApi.cancel(purchase.id, reason.trim())
        : purchasesApi.close(purchase.id, reason.trim()),
    meta: { silent: true },
    onSuccess: (updated) => {
      queryClient.setQueryData(["purchase", purchase.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["purchases"] });
      void queryClient.invalidateQueries({ queryKey: ["supplier", purchase.supplier.id] });
      toast.success(`${purchase.purchaseNumber} ${copy.done}`);
      onOpenChange(false);
      setReason("");
      setTouched(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !run.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (!reasonError) run.mutate();
          }}
        >
          <FormAlert message={error} />
          <Field data-invalid={touched && Boolean(reasonError)}>
            <FieldLabel htmlFor={`purchase-${action}-reason`}>Reason</FieldLabel>
            <Textarea
              id={`purchase-${action}-reason`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder={copy.placeholder}
              aria-invalid={touched && Boolean(reasonError)}
              autoFocus
            />
            <FieldDescription>Recorded on the order and in the audit log.</FieldDescription>
            {touched && reasonError && <FieldError>{reasonError}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {copy.keep}
            </Button>
            <Button type="submit" variant="destructive" disabled={run.isPending}>
              {run.isPending && <Spinner aria-hidden="true" />}
              {copy.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
