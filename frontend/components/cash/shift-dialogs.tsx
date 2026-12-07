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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorMessage } from "@/lib/api/client";
import { cashApi } from "@/lib/api/cash";
import type { ShiftReport } from "@/lib/api/pos";
import { CURRENCY, formatMoney } from "@/lib/format";
import { fromCents, toCents } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePermission } from "@/stores/auth-store";

const AMOUNT = /^\d*(\.\d{0,2})?$/;

function useShiftUpdate(onDone: () => void) {
  const queryClient = useQueryClient();
  return (report: ShiftReport) => {
    queryClient.setQueryData(["cash-shifts", "current"], report.status === "OPEN" ? report : null);
    queryClient.setQueryData(["cash-shift", report.id], report);
    void queryClient.invalidateQueries({ queryKey: ["cash-shifts", "list"] });
    void queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
    onDone();
  };
}

/** Adds float or removes cash (e.g. to the safe). Removing needs a supervisor unless you manage shifts. */
export function CashMovementDialog({
  shift,
  open,
  onOpenChange,
}: {
  shift: ShiftReport;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const canManage = usePermission("cash_shifts:manage");
  const [type, setType] = useState<"CASH_IN" | "CASH_OUT">("CASH_OUT");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [supervisor, setSupervisor] = useState<SupervisorValue>({ identifier: "", password: "" });
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useShiftUpdate(() => {
    toast.success(type === "CASH_IN" ? "Cash added to the drawer" : "Cash removed from the drawer");
    onOpenChange(false);
    setAmount("");
    setReason("");
  });

  const problems = {
    amount: toCents(amount) <= 0 ? "Enter an amount" : null,
    over:
      type === "CASH_OUT" && toCents(amount) > toCents(shift.cash.expectedCash)
        ? `The drawer should only hold ${formatMoney(shift.cash.expectedCash)}`
        : null,
    reason: reason.trim().length < 3 ? "Give a reason of at least 3 characters" : null,
    supervisor:
      !canManage && (!supervisor.identifier.trim() || !supervisor.password)
        ? "Enter the supervisor's sign-in details"
        : null,
  };

  const save = useMutation({
    mutationFn: () =>
      cashApi.movement(shift.id, {
        type,
        amount: fromCents(toCents(amount)),
        reason: reason.trim(),
        authorization: supervisorPayload(!canManage, supervisor),
      }),
    meta: { silent: true },
    onSuccess: done,
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cash in / out</DialogTitle>
          <DialogDescription>
            Record cash added to or taken out of the drawer during the shift.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (Object.values(problems).every((p) => !p)) save.mutate();
          }}
        >
          <FormAlert message={error} />
          <ToggleGroup
            type="single"
            variant="outline"
            value={type}
            onValueChange={(v) => v && setType(v as typeof type)}
            className="w-full"
            aria-label="Movement type"
          >
            <ToggleGroupItem value="CASH_OUT" className="flex-1">
              Remove cash
            </ToggleGroupItem>
            <ToggleGroupItem value="CASH_IN" className="flex-1">
              Add cash
            </ToggleGroupItem>
          </ToggleGroup>
          <FieldGroup>
            <Field data-invalid={touched && Boolean(problems.amount || problems.over)}>
              <FieldLabel htmlFor="movement-amount">Amount ({CURRENCY.symbol})</FieldLabel>
              <Input
                id="movement-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => AMOUNT.test(e.target.value) && setAmount(e.target.value)}
                autoFocus
              />
              <FieldDescription>
                Expected in drawer now: {formatMoney(shift.cash.expectedCash)}
              </FieldDescription>
              {touched && (problems.amount || problems.over) && (
                <FieldError>{problems.amount ?? problems.over}</FieldError>
              )}
            </Field>
            <Field data-invalid={touched && Boolean(problems.reason)}>
              <FieldLabel htmlFor="movement-reason">Reason</FieldLabel>
              <Input
                id="movement-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
                placeholder={
                  type === "CASH_OUT" ? "e.g. Moved to safe" : "e.g. Extra change from the safe"
                }
              />
              {touched && problems.reason && <FieldError>{problems.reason}</FieldError>}
            </Field>
          </FieldGroup>
          {!canManage && (
            <SupervisorFields
              value={supervisor}
              onChange={setSupervisor}
              action="move cash in or out of the drawer"
            />
          )}
          {touched && problems.supervisor && <FieldError>{problems.supervisor}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner aria-hidden="true" />}
              Record
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Ends the shift: count the drawer; the difference to what's expected is recorded. */
export function CloseShiftDialog({
  shift,
  open,
  onOpenChange,
  onClosed,
}: {
  shift: ShiftReport;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: (report: ShiftReport) => void;
}) {
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const expected = toCents(shift.cash.expectedCash);
  const difference = counted ? toCents(counted) - expected : null;

  const applyUpdate = useShiftUpdate(() => onOpenChange(false));
  const close = useMutation({
    mutationFn: () =>
      cashApi.close(shift.id, {
        actualCash: fromCents(toCents(counted)),
        note: note.trim() || null,
      }),
    meta: { silent: true },
    onSuccess: (report) => {
      applyUpdate(report);
      toast.success(`Shift ${report.shiftNumber} closed`);
      onClosed(report);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const needsNote = difference !== null && difference !== 0 && !note.trim();

  return (
    <Dialog open={open} onOpenChange={(o) => !close.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Close shift {shift.shiftNumber}</DialogTitle>
          <DialogDescription>
            Count all the cash in the drawer and enter the total.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (counted && !needsNote) close.mutate();
          }}
        >
          <FormAlert message={error} />
          <Field data-invalid={touched && !counted}>
            <FieldLabel htmlFor="counted-cash">Cash counted ({CURRENCY.symbol})</FieldLabel>
            <Input
              id="counted-cash"
              inputMode="decimal"
              value={counted}
              onChange={(e) => AMOUNT.test(e.target.value) && setCounted(e.target.value)}
              className="text-lg tabular-nums"
              autoFocus
            />
            {touched && !counted && <FieldError>Enter the amount you counted</FieldError>}
          </Field>
          <dl className="space-y-1.5 rounded-lg bg-muted/60 p-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Expected</dt>
              <dd className="tabular-nums">{formatMoney(shift.cash.expectedCash)}</dd>
            </div>
            {difference !== null && (
              <div
                className={cn(
                  "flex justify-between font-semibold",
                  difference < 0 && "text-destructive",
                  difference > 0 && "text-amber-700 dark:text-amber-400",
                  difference === 0 && "text-primary",
                )}
              >
                <dt>{difference === 0 ? "Balanced" : difference < 0 ? "Short" : "Over"}</dt>
                <dd className="tabular-nums">{formatMoney(fromCents(difference))}</dd>
              </div>
            )}
          </dl>
          <Field data-invalid={touched && needsNote}>
            <FieldLabel htmlFor="close-note">Note {difference ? "" : "(optional)"}</FieldLabel>
            <Textarea
              id="close-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder={difference ? "Explain the difference" : undefined}
            />
            {touched && needsNote && (
              <FieldError>Explain why the drawer doesn&apos;t balance</FieldError>
            )}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={close.isPending}>
              {close.isPending && <Spinner aria-hidden="true" />}
              Close shift
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
