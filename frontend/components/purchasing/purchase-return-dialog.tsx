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
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import { type Purchase, type PurchaseLine, purchasesApi } from "@/lib/api/purchasing";
import { formatMoney, formatQuantity } from "@/lib/format";
import { fromCents, toCents } from "@/lib/money";
import { toBaseQuantity } from "@/lib/packaging";
import { formatLineQuantity } from "./line-quantity";

const QTY_INPUT = /^\d*(\.\d{0,3})?$/;
const WHOLE_INPUT = /^\d*$/;

/** What the user typed for a line: whole packages (packaged lines only) + base units. */
interface Entry {
  packages: string;
  loose: string;
}

/** Base units entered for a line. */
const entered = (item: PurchaseLine, e: Entry | undefined) =>
  e ? Number(toBaseQuantity(e.packages, e.loose, item.packaging?.factor ?? 1)) : 0;

/** Received minus already returned. */
export const returnableQuantity = (i: PurchaseLine) =>
  Math.max(Number(i.quantityReceived) - Number(i.quantityReturned), 0);

/** Rough value of returning `quantity` of a line (the server calculates the exact credit). */
function estimateCredit(item: PurchaseLine, quantity: number): number {
  const q = quantity;
  if (!(q > 0)) return 0;
  return Math.round((toCents(item.lineTotal) * q) / Number(item.quantityOrdered));
}

/** Why `base` units can't be returned from a line, if they can't. */
function lineProblem(item: PurchaseLine, base: number): string | null {
  if (base > returnableQuantity(item))
    return `Max ${formatLineQuantity(returnableQuantity(item), item)}`;
  if (base > 0 && !item.product.unit.allowDecimal && !Number.isInteger(base))
    return `Whole ${item.product.unit.abbreviation || "units"} only`;
  return null;
}

/** Sends received goods back to the supplier: stock goes out, the supplier balance goes down. */
export function PurchaseReturnDialog({
  purchase,
  open,
  onOpenChange,
}: {
  purchase: Purchase;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [quantities, setQuantities] = useState<Record<string, Entry>>({});
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = purchase.items.filter((i) => returnableQuantity(i) > 0);
  const chosen = items.filter((i) => entered(i, quantities[i.id]) > 0);
  const over = items.filter((i) => lineProblem(i, entered(i, quantities[i.id])));
  const credit = chosen.reduce(
    (sum, i) => sum + estimateCredit(i, entered(i, quantities[i.id])),
    0,
  );
  const setEntry = (id: string, patch: Partial<Entry>) =>
    setQuantities((q) => ({ ...q, [id]: { ...(q[id] ?? { packages: "", loose: "" }), ...patch } }));

  const problems = {
    items: chosen.length === 0 ? "Enter a quantity for at least one item" : null,
    reason: reason.trim().length < 3 ? "Give a reason of at least 3 characters" : null,
  };
  const valid = !problems.items && !problems.reason && over.length === 0;

  const create = useMutation({
    mutationFn: () =>
      purchasesApi.returnGoods(purchase.id, {
        reason: reason.trim(),
        items: chosen.map((i) => ({
          purchaseItemId: i.id,
          quantity: String(entered(i, quantities[i.id])),
        })),
      }),
    meta: { silent: true },
    onSuccess: (updated) => {
      queryClient.setQueryData(["purchase", purchase.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["purchases"] });
      void queryClient.invalidateQueries({ queryKey: ["supplier", purchase.supplier.id] });
      void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      void queryClient.invalidateQueries({
        queryKey: ["supplier-statement", purchase.supplier.id],
      });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      const ret = updated.returns.at(-1);
      toast.success(ret ? `Return ${ret.returnNumber} recorded` : "Return recorded", {
        description: ret
          ? `${formatMoney(ret.totalAmount)} off the ${purchase.supplier.name} balance`
          : undefined,
      });
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (create.isPending) return;
        if (o) {
          setQuantities({});
          setReason("");
          setTouched(false);
          setError(null);
        }
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Return to supplier</DialogTitle>
          <DialogDescription>
            Goods leave stock (earliest-expiring batches first) and the amount is taken off what you
            owe {purchase.supplier.name}.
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
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <caption className="sr-only">Received items that can be returned</caption>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Can return</TableHead>
                  <TableHead className="w-28">Return</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const max = returnableQuantity(item);
                  const base = entered(item, quantities[item.id]);
                  const problem = lineProblem(item, base);
                  const unit = item.product.unit.abbreviation;
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-normal">
                        <p className="font-medium">{item.product.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">
                          {item.product.sku}
                        </p>
                      </TableCell>
                      <TableCell className="text-right whitespace-normal tabular-nums">
                        {formatLineQuantity(max, item)}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 text-xs">
                          {item.packaging && (
                            <>
                              <Input
                                value={quantities[item.id]?.packages ?? ""}
                                inputMode="numeric"
                                placeholder="0"
                                className="h-8 w-14 tabular-nums"
                                aria-label={`${item.packaging.name} of ${item.product.name} to return`}
                                aria-invalid={Boolean(problem)}
                                onChange={(e) =>
                                  WHOLE_INPUT.test(e.target.value) &&
                                  setEntry(item.id, { packages: e.target.value })
                                }
                              />
                              <span className="shrink-0 text-muted-foreground">
                                × {item.packaging.name} +
                              </span>
                            </>
                          )}
                          <Input
                            value={quantities[item.id]?.loose ?? ""}
                            inputMode="decimal"
                            placeholder="0"
                            className={
                              item.packaging ? "h-8 w-14 tabular-nums" : "h-8 w-24 tabular-nums"
                            }
                            aria-label={
                              item.packaging
                                ? `Loose ${unit} of ${item.product.name} to return`
                                : `Quantity of ${item.product.name} to return`
                            }
                            aria-invalid={Boolean(problem)}
                            onChange={(e) =>
                              QTY_INPUT.test(e.target.value) &&
                              setEntry(item.id, { loose: e.target.value })
                            }
                          />
                          {item.packaging && (
                            <span className="shrink-0 text-muted-foreground">{unit}</span>
                          )}
                        </div>
                        {item.packaging && base > 0 && !problem && (
                          <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                            = {formatQuantity(base)} {unit}
                          </p>
                        )}
                        {problem && <p className="mt-1 text-xs text-destructive">{problem}</p>}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {touched && problems.items && <FieldError>{problems.items}</FieldError>}

          <Field data-invalid={touched && Boolean(problems.reason)}>
            <FieldLabel htmlFor="purchase-return-reason">Reason</FieldLabel>
            <Textarea
              id="purchase-return-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder="e.g. Damaged on delivery; wrong item sent"
              aria-invalid={touched && Boolean(problems.reason)}
            />
            <FieldDescription>Shown on the supplier statement.</FieldDescription>
            {touched && problems.reason && <FieldError>{problems.reason}</FieldError>}
          </Field>

          <div className="flex items-center justify-between rounded-lg bg-muted/60 px-4 py-3">
            <span className="text-sm text-muted-foreground">Estimated credit</span>
            <span className="text-xl font-semibold tabular-nums">
              {formatMoney(fromCents(credit))}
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
