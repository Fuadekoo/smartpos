"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { ProductPicker, type PickedProduct } from "@/components/products/product-picker";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useT, useTDynamic } from "@/hooks/use-t";
import { errorMessage } from "@/lib/api/client";
import {
  inventoryApi,
  REASON_LABELS,
  STOCK_IN_REASONS,
  STOCK_OUT_REASONS,
  type StockAdjustment,
} from "@/lib/api/inventory";
import { CURRENCY, formatBusinessDate, formatQuantity, humanize } from "@/lib/format";
import type { MessageKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  changeTone,
  COST_TYPING,
  costProblem,
  QUANTITY_TYPING,
  quantityProblem,
  signed,
} from "./quantity";

export type AdjustmentMode = "in" | "out" | "count";

interface Line {
  key: string;
  product: PickedProduct | null;
  /** Quantity added/removed, or the counted quantity in count mode. */
  quantity: string;
  unitCost: string;
  batchNumber: string;
  expiryDate: string;
  /** Existing batch (stock out / count). "" = automatic. */
  batchId: string;
}

const AUTO_BATCH = "__auto__";

const COPY: Record<
  AdjustmentMode,
  { title: MessageKey; description: MessageKey; submit: MessageKey; done: MessageKey }
> = {
  in: {
    title: "inventory.stockIn",
    description: "inventory.sheet.inDescription",
    submit: "inventory.sheet.inSubmit",
    done: "inventory.sheet.inDone",
  },
  out: {
    title: "inventory.stockOut",
    description: "inventory.sheet.outDescription",
    submit: "inventory.sheet.outSubmit",
    done: "inventory.sheet.outDone",
  },
  count: {
    title: "inventory.stockCount",
    description: "inventory.sheet.countDescription",
    submit: "inventory.sheet.countSubmit",
    done: "inventory.sheet.countDone",
  },
};

const newLine = (): Line => ({
  key: crypto.randomUUID(),
  product: null,
  quantity: "",
  unitCost: "",
  batchNumber: "",
  expiryDate: "",
  batchId: "",
});

/** Multi-line stock in / stock out / stock count form in a side sheet. */
export function StockAdjustmentSheet({
  mode,
  branchId,
  branchName,
  open,
  onOpenChange,
  initialProduct,
}: {
  mode: AdjustmentMode;
  branchId: string;
  branchName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Start with this product on the first line (e.g. from a product's stock page). */
  initialProduct?: PickedProduct | null;
}) {
  const t = useT();
  const tDynamic = useTDynamic();
  const queryClient = useQueryClient();
  const copy = COPY[mode];
  const [reason, setReason] = useState<string>(mode === "in" ? "OPENING_STOCK" : "DAMAGE");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>(() => [withProduct(newLine(), initialProduct)]);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setReason(mode === "in" ? "OPENING_STOCK" : "DAMAGE");
    setNote("");
    setLines([withProduct(newLine(), initialProduct)]);
    setTouched(false);
    setError(null);
  }

  const problems = lines.map((l) => lineProblems(mode, l));
  const duplicates = duplicateKeys(lines);
  const hasProblems = problems.some((p) => Object.values(p).some(Boolean)) || duplicates.size > 0;

  const save = useMutation({
    mutationFn: (): Promise<StockAdjustment> => {
      const base = { branchId, note: note.trim() || null };
      if (mode === "in") {
        return inventoryApi.stockIn({
          ...base,
          reason: reason as (typeof STOCK_IN_REASONS)[number],
          items: lines.map((l) => ({
            productId: l.product!.id,
            quantity: l.quantity.trim(),
            unitCost: l.unitCost.trim(),
            ...(l.product!.trackBatches && l.batchNumber.trim()
              ? { batchNumber: l.batchNumber.trim() }
              : {}),
            ...(l.product!.trackBatches && l.expiryDate ? { expiryDate: l.expiryDate } : {}),
          })),
        });
      }
      if (mode === "out") {
        return inventoryApi.stockOut({
          ...base,
          reason: reason as (typeof STOCK_OUT_REASONS)[number],
          items: lines.map((l) => ({
            productId: l.product!.id,
            quantity: l.quantity.trim(),
            ...(l.batchId ? { batchId: l.batchId } : {}),
          })),
        });
      }
      return inventoryApi.stockCount({
        ...base,
        items: lines.map((l) => ({
          productId: l.product!.id,
          countedQuantity: l.quantity.trim(),
          ...(l.batchId ? { batchId: l.batchId } : {}),
        })),
      });
    },
    meta: { silent: true },
    onSuccess: (adjustment) => {
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      void queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success(`${t(copy.done)} · ${adjustment.adjustmentNumber}`);
      onOpenChange(false);
      reset();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const update = (key: string, patch: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const singleUseIds = lines
    .filter((l) => l.product && !l.product.trackBatches)
    .map((l) => l.product!.id);

  return (
    <Sheet open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <SheetContent className="w-full gap-0 sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{t(copy.title)}</SheetTitle>
          <SheetDescription>
            {t(copy.description)}
            {branchName && ` ${t("inventory.sheet.branchLabel", { branch: branchName })}`}
          </SheetDescription>
        </SheetHeader>
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (!hasProblems) save.mutate();
          }}
        >
          <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-4">
            <FormAlert message={error} />
            {mode !== "count" && (
              <Field>
                <FieldLabel htmlFor="adjust-reason">{t("inventory.reason")}</FieldLabel>
                <Select value={reason} onValueChange={setReason}>
                  <SelectTrigger id="adjust-reason" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(mode === "in" ? STOCK_IN_REASONS : STOCK_OUT_REASONS).map((r) => (
                      <SelectItem key={r} value={r}>
                        {tDynamic(`inventory.reason.${r}`, REASON_LABELS[r] ?? humanize(r))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}

            <div className="space-y-3">
              {lines.map((line, index) => (
                <LineEditor
                  key={line.key}
                  index={index}
                  mode={mode}
                  branchId={branchId}
                  line={line}
                  problems={touched ? problems[index] : {}}
                  duplicate={touched && duplicates.has(lineKey(line))}
                  excludeIds={singleUseIds.filter((id) => id !== line.product?.id)}
                  onChange={(patch) => update(line.key, patch)}
                  onRemove={
                    lines.length > 1
                      ? () => setLines((all) => all.filter((l) => l.key !== line.key))
                      : undefined
                  }
                />
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((all) => [...all, newLine()])}
                disabled={lines.length >= 100}
              >
                <Plus /> {t("inventory.addProduct")}
              </Button>
            </div>

            <Field>
              <FieldLabel htmlFor="adjust-note">{t("inventory.noteOptional")}</FieldLabel>
              <Textarea
                id="adjust-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder={
                  mode === "count"
                    ? t("inventory.sheet.notePlaceholderCount")
                    : t("inventory.sheet.notePlaceholder")
                }
              />
            </Field>
          </div>
          <Separator />
          <SheetFooter className="mt-0 flex-row justify-end">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("inventory.cancel")}
            </Button>
            <Button
              type="submit"
              variant={mode === "out" ? "destructive" : "default"}
              disabled={save.isPending}
            >
              {save.isPending && <Spinner aria-hidden="true" />}
              {t(copy.submit)}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function withProduct(line: Line, product?: PickedProduct | null): Line {
  if (!product) return line;
  return { ...line, product, unitCost: product.purchasePrice ?? "" };
}

const lineKey = (l: Line) => `${l.product?.id ?? ""}:${l.batchId}`;

/** The same product (and batch) on two lines would be ambiguous for a count. */
function duplicateKeys(lines: Line[]): Set<string> {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const l of lines) {
    if (!l.product) continue;
    const k = lineKey(l);
    if (seen.has(k)) dupes.add(k);
    seen.add(k);
  }
  return dupes;
}

interface LineProblems {
  product?: MessageKey | null;
  quantity?: MessageKey | null;
  unitCost?: MessageKey | null;
  expiryDate?: MessageKey | null;
  batchId?: MessageKey | null;
}

function lineProblems(mode: AdjustmentMode, l: Line): LineProblems {
  if (!l.product) return { product: "inventory.err.chooseProduct" };
  const allowDecimal = l.product.unit.allowDecimal;
  return {
    quantity: quantityProblem(l.quantity, { allowDecimal, allowZero: mode === "count" }),
    unitCost: mode === "in" ? costProblem(l.unitCost) : null,
    expiryDate:
      mode === "in" && l.product.trackBatches && l.product.trackExpiry && !l.expiryDate
        ? "inventory.err.expiryRequired"
        : null,
    batchId:
      mode === "count" && l.product.trackBatches && !l.batchId
        ? "inventory.err.chooseCountedBatch"
        : null,
  };
}

function LineEditor({
  index,
  mode,
  branchId,
  line,
  problems,
  duplicate,
  excludeIds,
  onChange,
  onRemove,
}: {
  index: number;
  mode: AdjustmentMode;
  branchId: string;
  line: Line;
  problems: LineProblems;
  duplicate: boolean;
  excludeIds: string[];
  onChange: (patch: Partial<Line>) => void;
  onRemove?: () => void;
}) {
  const t = useT();
  const product = line.product;
  const id = (name: string) => `line-${line.key}-${name}`;
  const needsStock = mode !== "in" && Boolean(product);

  const stock = useQuery({
    queryKey: ["inventory", "product", product?.id, branchId],
    queryFn: () => inventoryApi.productStock(product!.id, branchId),
    enabled: needsStock,
    staleTime: 15_000,
  });
  const branchRow = stock.data?.branches.find((b) => b.branch.id === branchId);
  const batches = (stock.data?.batches ?? []).filter((b) => b.branch.id === branchId);
  const batch = batches.find((b) => b.id === line.batchId);
  const systemQty = batch ? batch.quantityRemaining : (branchRow?.quantity ?? "0");
  const unit = product?.unit.abbreviation;

  const variance =
    mode === "count" &&
    product &&
    !quantityProblem(line.quantity, { allowZero: true }) &&
    (!product.trackBatches || batch)
      ? Number(line.quantity) - Number(systemQty)
      : null;
  const overdraw =
    mode === "out" && product && Number(line.quantity) > Number(systemQty) && stock.data
      ? t("inventory.sheet.onlyOnHand", { qty: formatQuantity(systemQty), unit: unit ?? "" })
      : null;

  return (
    <fieldset className="space-y-3 rounded-lg border p-3">
      <legend className="sr-only">{t("inventory.line", { n: index + 1 })}</legend>
      <div className="flex items-start gap-2">
        <Field data-invalid={Boolean(problems.product) || duplicate} className="min-w-0 flex-1">
          <FieldLabel htmlFor={id("product")} className="sr-only">
            {t("inventory.sheet.productN", { n: index + 1 })}
          </FieldLabel>
          <ProductPicker
            id={id("product")}
            value={product}
            excludeIds={excludeIds}
            invalid={Boolean(problems.product) || duplicate}
            onChange={(p) =>
              onChange({
                product: p,
                batchId: "",
                batchNumber: "",
                expiryDate: "",
                unitCost: line.unitCost || p.purchasePrice || "",
              })
            }
          />
          {problems.product && <FieldError>{t(problems.product)}</FieldError>}
          {duplicate && <FieldError>{t("inventory.sheet.duplicateLine")}</FieldError>}
        </Field>
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onRemove}
            aria-label={t("inventory.removeLine", { n: index + 1 })}
          >
            <Trash2 />
          </Button>
        )}
      </div>

      {product && (
        <div className="grid gap-3 sm:grid-cols-2">
          {mode !== "in" && product.trackBatches && (
            <Field data-invalid={Boolean(problems.batchId)} className="sm:col-span-2">
              <FieldLabel htmlFor={id("batch")}>{t("inventory.batch")}</FieldLabel>
              <Select
                value={line.batchId || (mode === "out" ? AUTO_BATCH : undefined)}
                onValueChange={(v) => onChange({ batchId: v === AUTO_BATCH ? "" : v })}
                disabled={stock.isPending}
              >
                <SelectTrigger
                  id={id("batch")}
                  className="w-full"
                  aria-invalid={Boolean(problems.batchId)}
                >
                  <SelectValue
                    placeholder={t(
                      stock.isPending
                        ? "inventory.sheet.loadingBatches"
                        : "inventory.sheet.chooseBatch",
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  {mode === "out" && (
                    <SelectItem value={AUTO_BATCH}>{t("inventory.sheet.autoBatch")}</SelectItem>
                  )}
                  {batches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.batchNumber} · {formatQuantity(b.quantityRemaining)} {unit}
                      {b.expiryDate &&
                        ` · ${t("inventory.expShort", { date: formatBusinessDate(b.expiryDate) })}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {stock.isSuccess && batches.length === 0 && (
                <FieldDescription>{t("inventory.sheet.noBatchesHere")}</FieldDescription>
              )}
              {problems.batchId && <FieldError>{t(problems.batchId)}</FieldError>}
            </Field>
          )}

          <Field data-invalid={Boolean(problems.quantity || overdraw)}>
            <FieldLabel htmlFor={id("qty")}>
              {t(mode === "count" ? "inventory.sheet.countedQty" : "inventory.quantity")}
            </FieldLabel>
            <InputGroup>
              <InputGroupInput
                id={id("qty")}
                inputMode="decimal"
                value={line.quantity}
                onChange={(e) =>
                  QUANTITY_TYPING.test(e.target.value) && onChange({ quantity: e.target.value })
                }
                aria-invalid={Boolean(problems.quantity || overdraw)}
              />
              {unit && (
                <InputGroupAddon align="inline-end">
                  <InputGroupText>{unit}</InputGroupText>
                </InputGroupAddon>
              )}
            </InputGroup>
            {needsStock && stock.data && (
              <FieldDescription>
                {t("inventory.sheet.systemQty", {
                  qty: formatQuantity(systemQty),
                  unit: unit ?? "",
                })}
                {variance !== null && (
                  <>
                    {" · "}
                    <span className={cn("font-medium", changeTone(variance))}>
                      {variance === 0
                        ? t("inventory.sheet.noDifference")
                        : `${signed(variance, formatQuantity)} ${unit ?? ""}`}
                    </span>
                  </>
                )}
              </FieldDescription>
            )}
            {(problems.quantity || overdraw) && (
              <FieldError>{problems.quantity ? t(problems.quantity) : overdraw}</FieldError>
            )}
          </Field>

          {mode === "in" && (
            <Field data-invalid={Boolean(problems.unitCost)}>
              <FieldLabel htmlFor={id("cost")}>{t("inventory.unitCost")}</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <InputGroupText>{CURRENCY.symbol}</InputGroupText>
                </InputGroupAddon>
                <InputGroupInput
                  id={id("cost")}
                  inputMode="decimal"
                  value={line.unitCost}
                  onChange={(e) =>
                    COST_TYPING.test(e.target.value) && onChange({ unitCost: e.target.value })
                  }
                  aria-invalid={Boolean(problems.unitCost)}
                />
              </InputGroup>
              {problems.unitCost && <FieldError>{t(problems.unitCost)}</FieldError>}
            </Field>
          )}

          {mode === "in" && product.trackBatches && (
            <>
              <Field>
                <FieldLabel htmlFor={id("batch-no")}>{t("inventory.sheet.batchNumber")}</FieldLabel>
                <Input
                  id={id("batch-no")}
                  value={line.batchNumber}
                  maxLength={64}
                  onChange={(e) => onChange({ batchNumber: e.target.value })}
                  placeholder={t("inventory.sheet.generatedIfEmpty")}
                />
              </Field>
              <Field data-invalid={Boolean(problems.expiryDate)}>
                <FieldLabel htmlFor={id("expiry")}>
                  {t(
                    product.trackExpiry
                      ? "inventory.sheet.expiryDate"
                      : "inventory.sheet.expiryDateOptional",
                  )}
                </FieldLabel>
                <Input
                  id={id("expiry")}
                  type="date"
                  value={line.expiryDate}
                  onChange={(e) => onChange({ expiryDate: e.target.value })}
                  aria-invalid={Boolean(problems.expiryDate)}
                />
                {problems.expiryDate && <FieldError>{t(problems.expiryDate)}</FieldError>}
              </Field>
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}
