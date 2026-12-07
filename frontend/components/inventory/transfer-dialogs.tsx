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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/use-t";
import { errorMessage } from "@/lib/api/client";
import { type StockTransfer, transfersApi } from "@/lib/api/inventory";
import { formatNumber, formatQuantity } from "@/lib/format";
import { QUANTITY_TYPING, quantityProblem } from "./quantity";

function useTransferUpdate() {
  const queryClient = useQueryClient();
  return (transfer: StockTransfer) => {
    queryClient.setQueryData(["stock-transfer", transfer.id], transfer);
    void queryClient.invalidateQueries({ queryKey: ["stock-transfers"] });
    void queryClient.invalidateQueries({ queryKey: ["inventory"] });
    void queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
  };
}

/** Confirms dispatch: stock leaves the source branch. */
export function DispatchTransferDialog({
  transfer,
  open,
  onOpenChange,
}: {
  transfer: StockTransfer;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const done = useTransferUpdate();
  const [error, setError] = useState<string | null>(null);
  const dispatch = useMutation({
    mutationFn: () => transfersApi.dispatch(transfer.id),
    meta: { silent: true },
    onSuccess: (updated) => {
      done(updated);
      toast.success(t("inventory.transfer.toastDispatched", { number: updated.transferNumber }));
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (dispatch.isPending) return;
        setError(null);
        onOpenChange(o);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("inventory.transfer.dispatchTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              transfer.items.length === 1
                ? "inventory.transfer.dispatchDescOne"
                : "inventory.transfer.dispatchDescOther",
              {
                count: formatNumber(transfer.items.length),
                from: transfer.fromBranch.name,
                to: transfer.toBranch.name,
              },
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <FormAlert message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={dispatch.isPending}>
            {t("inventory.transfer.notYet")}
          </AlertDialogCancel>
          <Button onClick={() => dispatch.mutate()} disabled={dispatch.isPending}>
            {dispatch.isPending && <Spinner aria-hidden="true" />}
            {t("inventory.transfer.dispatch")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Receive at the destination: in full, or with the quantities that actually arrived. */
export function ReceiveTransferDialog({
  transfer,
  open,
  onOpenChange,
}: {
  transfer: StockTransfer;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const done = useTransferUpdate();
  const [received, setReceived] = useState<Record<string, string>>(() =>
    Object.fromEntries(transfer.items.map((i) => [i.id, i.quantity])),
  );
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems = Object.fromEntries(
    transfer.items.map((i) => {
      const value = received[i.id] ?? "";
      const base = quantityProblem(value, { allowZero: true });
      const key = base ?? (Number(value) > Number(i.quantity) ? "inventory.err.exceedsSent" : null);
      return [i.id, key ? t(key) : null];
    }),
  );
  const invalid = Object.values(problems).some(Boolean);
  const partial = transfer.items.some((i) => Number(received[i.id]) !== Number(i.quantity));

  const receive = useMutation({
    mutationFn: () =>
      transfersApi.receive(transfer.id, {
        note: note.trim() || null,
        ...(partial
          ? {
              items: transfer.items.map((i) => ({
                itemId: i.id,
                quantityReceived: received[i.id].trim(),
              })),
            }
          : {}),
      }),
    meta: { silent: true },
    onSuccess: (updated) => {
      done(updated);
      toast.success(t("inventory.transfer.toastReceived", { number: updated.transferNumber }));
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !receive.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("inventory.transfer.receiveTitle")}</DialogTitle>
          <DialogDescription>
            {t("inventory.transfer.receiveDescription", { branch: transfer.toBranch.name })}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (!invalid) receive.mutate();
          }}
        >
          <FormAlert message={error} />
          <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-lg border">
            {transfer.items.map((i) => {
              const id = `receive-${i.id}`;
              const problem = touched ? problems[i.id] : null;
              return (
                <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <Label htmlFor={id} className="block truncate">
                      {i.product.name}
                    </Label>
                    <p className="font-mono text-xs text-muted-foreground">
                      {i.product.sku}
                      {i.batch &&
                        ` · ${t("inventory.batchNo", { number: i.batch.batchNumber })}`} ·{" "}
                      {t("inventory.transfer.sentQty", { qty: formatQuantity(i.quantity) })}
                    </p>
                  </div>
                  <Field data-invalid={Boolean(problem)} className="w-32">
                    <Input
                      id={id}
                      inputMode="decimal"
                      value={received[i.id] ?? ""}
                      onChange={(e) =>
                        QUANTITY_TYPING.test(e.target.value) &&
                        setReceived((r) => ({ ...r, [i.id]: e.target.value }))
                      }
                      aria-invalid={Boolean(problem)}
                      className="text-right tabular-nums"
                    />
                    {problem && <FieldError>{problem}</FieldError>}
                  </Field>
                </li>
              );
            })}
          </ul>
          <Field>
            <FieldLabel htmlFor="receive-note">{t("inventory.noteOptional")}</FieldLabel>
            <Textarea
              id="receive-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder={t("inventory.transfer.receiveNotePlaceholder")}
            />
            {partial && <FieldDescription>{t("inventory.transfer.shortNotice")}</FieldDescription>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("inventory.cancel")}
            </Button>
            <Button type="submit" disabled={receive.isPending}>
              {receive.isPending && <Spinner aria-hidden="true" />}
              {t(
                partial
                  ? "inventory.transfer.receiveWithShortage"
                  : "inventory.transfer.receiveAll",
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Cancels a draft, or returns an in-transit transfer to the source branch. */
export function CancelTransferDialog({
  transfer,
  open,
  onOpenChange,
}: {
  transfer: StockTransfer;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const done = useTransferUpdate();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonError = reason.trim().length < 3 ? t("inventory.err.reasonMin3") : null;
  const inTransit = transfer.status === "IN_TRANSIT";

  const cancel = useMutation({
    mutationFn: () => transfersApi.cancel(transfer.id, reason.trim()),
    meta: { silent: true },
    onSuccess: (updated) => {
      done(updated);
      toast.success(t("inventory.transfer.toastCancelled", { number: updated.transferNumber }));
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !cancel.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("inventory.transfer.cancelTitle")}</DialogTitle>
          <DialogDescription>
            {inTransit
              ? t("inventory.transfer.cancelDescInTransit", { branch: transfer.fromBranch.name })
              : t("inventory.transfer.cancelDescDraft")}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (!reasonError) cancel.mutate();
          }}
        >
          <FormAlert message={error} />
          <Field data-invalid={touched && Boolean(reasonError)}>
            <FieldLabel htmlFor="cancel-transfer-reason">{t("inventory.reason")}</FieldLabel>
            <Textarea
              id="cancel-transfer-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder={t("inventory.transfer.cancelReasonPlaceholder")}
              aria-invalid={touched && Boolean(reasonError)}
              autoFocus
            />
            <FieldDescription>{t("inventory.transfer.auditLogged")}</FieldDescription>
            {touched && reasonError && <FieldError>{reasonError}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("inventory.transfer.keep")}
            </Button>
            <Button type="submit" variant="destructive" disabled={cancel.isPending}>
              {cancel.isPending && <Spinner aria-hidden="true" />}
              {t("inventory.transfer.cancelTitle")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
