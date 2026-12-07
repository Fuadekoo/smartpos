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
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, newIdempotencyKey } from "@/lib/api/client";
import {
  type Purchase,
  type PurchaseLine,
  type ReceiveInput,
  purchasesApi,
} from "@/lib/api/purchasing";
import { businessToday } from "@/lib/dates";
import { formatMoney, formatQuantity } from "@/lib/format";
import { splitPackaged, toBaseQuantity } from "@/lib/packaging";
import { formatLineQuantity } from "./line-quantity";

const QTY_INPUT = /^\d*(\.\d{0,3})?$/;
const WHOLE_INPUT = /^\d*$/;

interface LineState {
  /** Whole packages (only for lines ordered in a packaging). */
  packages: string;
  /** Base units (loose units on packaged lines). */
  quantity: string;
  batchNumber: string;
  expiryDate: string;
  manufactureDate: string;
}

const EMPTY_LINE: LineState = {
  packages: "",
  quantity: "",
  batchNumber: "",
  expiryDate: "",
  manufactureDate: "",
};

const outstanding = (i: PurchaseLine) => Number(i.quantityOutstanding);

/** Base units entered on a line (packages × factor + loose units). */
const enteredBase = (item: PurchaseLine, line: LineState | undefined) =>
  line ? Number(toBaseQuantity(line.packages, line.quantity, item.packaging?.factor ?? 1)) : 0;

/** Splits a base quantity into the line's packages + loose units for the inputs. */
function quantityFields(
  item: PurchaseLine,
  base: string,
): Pick<LineState, "packages" | "quantity"> {
  if (!item.packaging) return { packages: "", quantity: base };
  const { packages, rest } = splitPackaged(base, item.packaging.factor);
  return { packages: packages ? String(packages) : "", quantity: rest ? String(rest) : "" };
}

function initialLines(purchase: Purchase): Record<string, LineState> {
  return Object.fromEntries(
    purchase.items
      .filter((i) => outstanding(i) > 0)
      .map((i) => [i.id, { ...EMPTY_LINE, ...quantityFields(i, i.quantityOutstanding) }]),
  );
}

function lineProblems(item: PurchaseLine, line: LineState | undefined) {
  const out: Partial<Record<keyof LineState, string>> = {};
  if (!line || (!line.quantity && !line.packages)) return out;
  const q = enteredBase(item, line);
  if (!(q >= 0)) out.quantity = "Enter a quantity";
  else if (q > outstanding(item))
    out.quantity = `At most ${formatLineQuantity(item.quantityOutstanding, item)}`;
  else if (!item.product.unit.allowDecimal && !Number.isInteger(q))
    out.quantity = `Whole ${item.product.unit.abbreviation || "units"} only`;
  if (q > 0 && item.product.trackBatches) {
    if (item.product.trackExpiry && !line.expiryDate) out.expiryDate = "Enter the expiry date";
    if (line.expiryDate && line.expiryDate < businessToday())
      out.expiryDate = "This date has already passed";
    if (line.manufactureDate && line.manufactureDate > businessToday())
      out.manufactureDate = "Can't be in the future";
    if (line.batchNumber.length > 64) out.batchNumber = "At most 64 characters";
  }
  return out;
}

/**
 * Records a delivery (goods receipt): full or partial quantities per line, with
 * batch and expiry details for batch-tracked products.
 */
export function ReceiveGoodsDialog({
  purchase,
  open,
  onOpenChange,
}: {
  purchase: Purchase;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [lines, setLines] = useState<Record<string, LineState>>(() => initialLines(purchase));
  const [deliveryNote, setDeliveryNote] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState(purchase.supplierInvoiceNumber ?? "");
  const [invoiceDate, setInvoiceDate] = useState(purchase.supplierInvoiceDate ?? "");
  const [note, setNote] = useState("");
  // One key per delivery: a retry after a network error never books the goods twice.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = purchase.items.filter((i) => outstanding(i) > 0);
  const chosen = items.filter((i) => enteredBase(i, lines[i.id]) > 0);
  const anyLineProblem = items.some((i) => Object.keys(lineProblems(i, lines[i.id])).length > 0);
  const noItems = chosen.length === 0 ? "Enter a quantity for at least one line" : null;
  const valid = !noItems && !anyLineProblem;

  function reset() {
    setLines(initialLines(purchase));
    setDeliveryNote("");
    setNote("");
    setTouched(false);
    setError(null);
    setIdempotencyKey(newIdempotencyKey());
  }

  const receive = useMutation({
    mutationFn: () => {
      const body: ReceiveInput = {
        items: chosen.map((i) => {
          const l = lines[i.id];
          return {
            purchaseItemId: i.id,
            quantity: String(enteredBase(i, l)),
            ...(i.product.trackBatches && l.batchNumber.trim()
              ? { batchNumber: l.batchNumber.trim() }
              : {}),
            ...(i.product.trackBatches && l.expiryDate ? { expiryDate: l.expiryDate } : {}),
            ...(i.product.trackBatches && l.manufactureDate
              ? { manufactureDate: l.manufactureDate }
              : {}),
          };
        }),
        deliveryNote: deliveryNote.trim() || null,
        ...(invoiceNumber.trim() ? { supplierInvoiceNumber: invoiceNumber.trim() } : {}),
        ...(invoiceDate ? { supplierInvoiceDate: invoiceDate } : {}),
        note: note.trim() || null,
      };
      return purchasesApi.receive(purchase.id, body, idempotencyKey);
    },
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
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      const receipt = updated.receipts.at(-1);
      toast.success(
        receipt ? `Goods receipt ${receipt.receiptNumber} recorded` : "Goods received",
        {
          description: receipt ? `${formatMoney(receipt.totalCost)} added to stock` : undefined,
        },
      );
      onOpenChange(false);
      reset();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const setLine = (id: string, patch: Partial<LineState>) =>
    setLines((ls) => ({
      ...ls,
      [id]: {
        ...EMPTY_LINE,
        ...ls[id],
        ...patch,
      },
    }));

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (receive.isPending) return;
        if (o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Receive goods</DialogTitle>
          <DialogDescription>
            Enter what was actually delivered for {purchase.purchaseNumber}. Stock is added at
            landed cost and the supplier balance goes up.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (valid) receive.mutate();
          }}
        >
          <FormAlert message={error} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {chosen.length} of {items.length} lines selected
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines(initialLines(purchase))}
              >
                Fill outstanding
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setLines((ls) =>
                    Object.fromEntries(
                      Object.entries(ls).map(([k, v]) => [k, { ...v, packages: "", quantity: "" }]),
                    ),
                  )
                }
              >
                Clear
              </Button>
            </div>
          </div>

          <ul className="divide-y rounded-lg border">
            {items.map((item) => {
              const line = lines[item.id];
              const problems = lineProblems(item, line);
              const base = enteredBase(item, line);
              const batch = item.product.trackBatches && base > 0;
              const unit = item.product.unit.abbreviation;
              const qtyId = `receive-${item.id}-qty`;
              return (
                <li key={item.id} className="space-y-3 p-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-medium">{item.product.name}</p>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{item.product.sku}</span> · ordered{" "}
                        {formatLineQuantity(item.quantityOrdered, item)} · received{" "}
                        {formatLineQuantity(item.quantityReceived, item)} ·{" "}
                        <span className="font-medium text-foreground">
                          {formatLineQuantity(item.quantityOutstanding, item)} outstanding
                        </span>
                      </p>
                    </div>
                    <Field
                      data-invalid={Boolean(problems.quantity)}
                      className={
                        item.packaging ? "w-full sm:w-64 sm:shrink-0" : "w-full sm:w-32 sm:shrink-0"
                      }
                    >
                      <FieldLabel htmlFor={qtyId} className="sr-only sm:not-sr-only">
                        Receiving
                      </FieldLabel>
                      {item.packaging ? (
                        <div className="flex items-center gap-2 text-sm">
                          <Input
                            id={qtyId}
                            value={line?.packages ?? ""}
                            inputMode="numeric"
                            placeholder="0"
                            className="w-16 tabular-nums"
                            aria-label={`${item.packaging.name} of ${item.product.name} received`}
                            aria-invalid={Boolean(problems.quantity)}
                            onChange={(e) =>
                              WHOLE_INPUT.test(e.target.value) &&
                              setLine(item.id, { packages: e.target.value })
                            }
                          />
                          <span className="shrink-0 text-muted-foreground">
                            × {item.packaging.name} +
                          </span>
                          <Input
                            value={line?.quantity ?? ""}
                            inputMode="decimal"
                            placeholder="0"
                            className="w-16 tabular-nums"
                            aria-label={`Loose ${unit} of ${item.product.name} received`}
                            aria-invalid={Boolean(problems.quantity)}
                            onChange={(e) =>
                              QTY_INPUT.test(e.target.value) &&
                              setLine(item.id, { quantity: e.target.value })
                            }
                          />
                          <span className="shrink-0 text-muted-foreground">{unit}</span>
                        </div>
                      ) : (
                        <Input
                          id={qtyId}
                          value={line?.quantity ?? ""}
                          inputMode="decimal"
                          placeholder="0"
                          className="tabular-nums"
                          aria-label={`Quantity of ${item.product.name} received`}
                          aria-invalid={Boolean(problems.quantity)}
                          onChange={(e) =>
                            QTY_INPUT.test(e.target.value) &&
                            setLine(item.id, { quantity: e.target.value })
                          }
                        />
                      )}
                      {item.packaging && base > 0 && !problems.quantity && (
                        <p className="text-xs text-muted-foreground tabular-nums">
                          = {formatQuantity(base)} {unit}
                        </p>
                      )}
                      {problems.quantity && <FieldError>{problems.quantity}</FieldError>}
                    </Field>
                  </div>
                  {batch && (
                    <FieldGroup className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-3">
                      <Field data-invalid={Boolean(problems.batchNumber)}>
                        <FieldLabel htmlFor={`receive-${item.id}-batch`}>
                          Batch number (optional)
                        </FieldLabel>
                        <Input
                          id={`receive-${item.id}-batch`}
                          value={line.batchNumber}
                          maxLength={64}
                          placeholder="Generated if empty"
                          onChange={(e) => setLine(item.id, { batchNumber: e.target.value })}
                        />
                        {problems.batchNumber && <FieldError>{problems.batchNumber}</FieldError>}
                      </Field>
                      <Field data-invalid={touched && Boolean(problems.expiryDate)}>
                        <FieldLabel htmlFor={`receive-${item.id}-expiry`}>
                          Expiry date{item.product.trackExpiry ? "" : " (optional)"}
                        </FieldLabel>
                        <Input
                          id={`receive-${item.id}-expiry`}
                          type="date"
                          value={line.expiryDate}
                          min={businessToday()}
                          aria-invalid={touched && Boolean(problems.expiryDate)}
                          onChange={(e) => setLine(item.id, { expiryDate: e.target.value })}
                        />
                        {touched && problems.expiryDate && (
                          <FieldError>{problems.expiryDate}</FieldError>
                        )}
                      </Field>
                      <Field data-invalid={Boolean(problems.manufactureDate)}>
                        <FieldLabel htmlFor={`receive-${item.id}-mfg`}>
                          Manufactured (optional)
                        </FieldLabel>
                        <Input
                          id={`receive-${item.id}-mfg`}
                          type="date"
                          value={line.manufactureDate}
                          max={businessToday()}
                          onChange={(e) => setLine(item.id, { manufactureDate: e.target.value })}
                        />
                        {problems.manufactureDate && (
                          <FieldError>{problems.manufactureDate}</FieldError>
                        )}
                      </Field>
                    </FieldGroup>
                  )}
                </li>
              );
            })}
          </ul>
          {touched && noItems && <FieldError>{noItems}</FieldError>}

          <FieldGroup className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="receive-delivery-note">Delivery note no. (optional)</FieldLabel>
              <Input
                id="receive-delivery-note"
                value={deliveryNote}
                maxLength={100}
                onChange={(e) => setDeliveryNote(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="receive-invoice">Supplier invoice no. (optional)</FieldLabel>
              <Input
                id="receive-invoice"
                value={invoiceNumber}
                maxLength={100}
                onChange={(e) => setInvoiceNumber(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="receive-invoice-date">Invoice date (optional)</FieldLabel>
              <Input
                id="receive-invoice-date"
                type="date"
                value={invoiceDate}
                max={businessToday()}
                onChange={(e) => setInvoiceDate(e.target.value)}
              />
            </Field>
            <Field className="sm:col-span-3">
              <FieldLabel htmlFor="receive-note">Note (optional)</FieldLabel>
              <Textarea
                id="receive-note"
                value={note}
                rows={2}
                maxLength={500}
                placeholder="e.g. Two cartons damaged in transit"
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </FieldGroup>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={receive.isPending}>
              {receive.isPending && <Spinner aria-hidden="true" />}
              Receive goods
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
