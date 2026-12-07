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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "@/lib/api/client";
import { REFERENCE_REQUIRED, type Sale } from "@/lib/api/pos";
import { REFUND_METHODS, type RefundMethod, type ReturnCondition, salesApi } from "@/lib/api/sales";
import { formatMoney, formatQuantity, paymentMethodLabel } from "@/lib/format";
import { formatPackagedQuantity } from "@/lib/packaging";
import { fromCents, toCents } from "@/lib/money";
import { usePermission } from "@/stores/auth-store";

const CONDITIONS: Array<{ value: ReturnCondition; label: string }> = [
  { value: "RESELLABLE", label: "Resellable (back to stock)" },
  { value: "DAMAGED", label: "Damaged" },
  { value: "EXPIRED", label: "Expired" },
];

interface LineState {
  quantity: string;
  condition: ReturnCondition;
}

/** Remaining quantity of a sale line that can still be returned. */
export function returnable(item: Sale["items"][number]): number {
  return Math.max(Number(item.quantity) - Number(item.returnedQuantity), 0);
}

/** Estimated refund for a returned quantity, pro-rata to what was paid for the line. */
export function estimateRefund(item: Sale["items"][number], quantity: string): number {
  const q = Number(quantity);
  if (!(q > 0)) return 0;
  return Math.round((toCents(item.lineTotal) * q) / Number(item.quantity));
}

export function ReturnDialog({
  sale,
  open,
  onOpenChange,
}: {
  sale: Sale;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const canReturn = usePermission("sales:return");
  const originalMethod = sale.payments.find((p) => p.direction === "PAYMENT")?.method;
  const defaultMethod: RefundMethod =
    originalMethod && (REFUND_METHODS as readonly string[]).includes(originalMethod)
      ? (originalMethod as RefundMethod)
      : "CASH";

  const [lines, setLines] = useState<Record<string, LineState>>({});
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<RefundMethod>(defaultMethod);
  const [reference, setReference] = useState("");
  const [supervisor, setSupervisor] = useState<SupervisorValue>({ identifier: "", password: "" });
  const [override, setOverride] = useState(false);
  const [windowExpired, setWindowExpired] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = sale.items.filter((i) => returnable(i) > 0);
  const chosen = items.filter((i) => Number(lines[i.id]?.quantity) > 0);
  const estimate = chosen.reduce((sum, i) => sum + estimateRefund(i, lines[i.id].quantity), 0);

  const problems = {
    items: chosen.length === 0 ? "Choose at least one item to return" : null,
    reason: reason.trim().length < 3 ? "Give a reason of at least 3 characters" : null,
    reference:
      REFERENCE_REQUIRED.has(method) && !reference.trim() ? "Enter the refund reference" : null,
    supervisor:
      !canReturn && (!supervisor.identifier.trim() || !supervisor.password)
        ? "Enter the supervisor's sign-in details"
        : null,
  };
  const valid = Object.values(problems).every((p) => !p);

  const create = useMutation({
    mutationFn: () =>
      salesApi.createReturn({
        saleId: sale.id,
        reason: reason.trim(),
        refundMethod: method,
        ...(reference.trim() ? { refundReference: reference.trim() } : {}),
        items: chosen.map((i) => ({
          saleItemId: i.id,
          quantity: String(Number(lines[i.id].quantity)),
          condition: lines[i.id].condition,
        })),
        authorization: supervisorPayload(!canReturn, supervisor),
        overrideReturnWindow: override,
      }),
    meta: { silent: true },
    onSuccess: (ret) => {
      void queryClient.invalidateQueries({ queryKey: ["sale", sale.id] });
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["returns"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success(`Return ${ret.returnNumber} recorded`, {
        description: `Refund ${formatMoney(ret.totals.totalRefund)} by ${paymentMethodLabel(ret.refundMethod)}`,
      });
      onOpenChange(false);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "RETURN_WINDOW_EXPIRED") setWindowExpired(true);
      setError(errorMessage(e));
    },
  });

  const setLine = (id: string, patch: Partial<LineState>) =>
    setLines((ls) => ({
      ...ls,
      [id]: {
        ...{ quantity: "", condition: "RESELLABLE" as ReturnCondition },
        ...ls[id],
        ...patch,
      },
    }));

  return (
    <Dialog open={open} onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Return items</DialogTitle>
          <DialogDescription>
            Choose what the customer is bringing back. Resellable items go back into stock.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (valid) create.mutate();
          }}
        >
          <FormAlert message={error} />

          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">Items that can be returned</caption>
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="px-3 py-2 text-right font-medium">Can return</th>
                  <th className="px-3 py-2 font-medium">Return</th>
                  <th className="px-3 py-2 font-medium">Condition</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((item) => {
                  const max = returnable(item);
                  const state = lines[item.id];
                  const over = Number(state?.quantity) > max;
                  return (
                    <tr key={item.id}>
                      <td className="px-3 py-2">
                        <p className="font-medium">{item.productName}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatMoney(item.unitPrice)} each · paid {formatMoney(item.lineTotal)}
                        </p>
                        {item.packaging && (
                          // Returns are counted in single units, whatever package was sold.
                          <p className="text-xs text-muted-foreground">
                            Sold as {formatQuantity(item.packageQuantity ?? "0")} ×{" "}
                            {item.packaging.name} · 1 {item.packaging.name} ={" "}
                            {formatQuantity(item.packaging.factor)} — return single units
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatQuantity(max)}
                        {item.packaging && max >= Number(item.packaging.factor) && (
                          <span className="block text-xs text-muted-foreground">
                            {formatPackagedQuantity(max, item.packaging, "")}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          value={state?.quantity ?? ""}
                          inputMode="decimal"
                          placeholder="0"
                          className="h-8 w-20 tabular-nums"
                          aria-label={`Quantity of ${item.productName} to return`}
                          aria-invalid={over}
                          onChange={(e) =>
                            /^\d*(\.\d{0,3})?$/.test(e.target.value) &&
                            setLine(item.id, { quantity: e.target.value })
                          }
                        />
                        {over && (
                          <p className="mt-1 text-xs text-destructive">Max {formatQuantity(max)}</p>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <Select
                          value={state?.condition ?? "RESELLABLE"}
                          onValueChange={(v) =>
                            setLine(item.id, { condition: v as ReturnCondition })
                          }
                        >
                          <SelectTrigger
                            size="sm"
                            className="w-48"
                            aria-label={`Condition of ${item.productName}`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CONDITIONS.map((c) => (
                              <SelectItem key={c.value} value={c.value}>
                                {c.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {touched && problems.items && <FieldError>{problems.items}</FieldError>}

          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="refund-method">Refund method</FieldLabel>
              <Select value={method} onValueChange={(v) => setMethod(v as RefundMethod)}>
                <SelectTrigger id="refund-method" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REFUND_METHODS.map((m) => (
                    <SelectItem
                      key={m}
                      value={m}
                      disabled={m === "CUSTOMER_CREDIT" && !sale.customer}
                    >
                      {paymentMethodLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field data-invalid={touched && Boolean(problems.reference)}>
              <FieldLabel htmlFor="refund-ref">
                Reference {REFERENCE_REQUIRED.has(method) ? "" : "(optional)"}
              </FieldLabel>
              <Input
                id="refund-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                maxLength={100}
              />
              {touched && problems.reference && <FieldError>{problems.reference}</FieldError>}
            </Field>
            <Field className="sm:col-span-2" data-invalid={touched && Boolean(problems.reason)}>
              <FieldLabel htmlFor="return-reason">Reason</FieldLabel>
              <Textarea
                id="return-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder="e.g. Customer changed their mind; packaging damaged"
              />
              {touched && problems.reason && <FieldError>{problems.reason}</FieldError>}
            </Field>
          </FieldGroup>

          {windowExpired && (
            <div className="flex items-start gap-2 rounded-lg border p-3">
              <Checkbox
                id="override-window"
                checked={override}
                onCheckedChange={(v) => setOverride(v === true)}
              />
              <Label htmlFor="override-window" className="text-sm leading-snug font-normal">
                Accept this return even though the return period has passed (manager decision).
              </Label>
            </div>
          )}

          {!canReturn && (
            <SupervisorFields
              value={supervisor}
              onChange={setSupervisor}
              action="process returns"
            />
          )}
          {touched && problems.supervisor && <FieldError>{problems.supervisor}</FieldError>}

          <div className="flex items-center justify-between rounded-lg bg-muted/60 px-4 py-3">
            <span className="text-sm text-muted-foreground">Estimated refund</span>
            <span className="text-xl font-semibold tabular-nums">
              {formatMoney(fromCents(estimate))}
            </span>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Spinner aria-hidden="true" />}
              Record return
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
