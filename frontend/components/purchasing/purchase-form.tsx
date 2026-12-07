"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PackagePlus, Save, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { SelectField, TextField } from "@/components/forms/fields";
import { FormAlert } from "@/components/forms/form-alert";
import { type PickedProduct, ProductPicker } from "@/components/products/product-picker";
import { type PickedSupplier, SupplierPicker } from "@/components/purchasing/supplier-picker";
import { EmptyState } from "@/components/data/query-state";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useActiveBranch } from "@/hooks/use-active-branch";
import type { Product, ProductPackaging } from "@/lib/api/catalog";
import {
  type Purchase,
  type PurchaseInput,
  type PurchaseLineInput,
  purchasesApi,
} from "@/lib/api/purchasing";
import { businessToday } from "@/lib/dates";
import { CURRENCY, formatMoney, formatQuantity } from "@/lib/format";
import { applyApiError } from "@/lib/forms";
import { fromCents, toCents } from "@/lib/money";
import { useAuthStore } from "@/stores/auth-store";

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const COST = /^\d{1,6}(\.\d{1,4})?$/;
const QTY = /^\d{1,8}(\.\d{1,3})?$/;
const RATE = /^\d{1,3}(\.\d{1,4})?$/;
const optionalMoney = z.union([
  z.literal(""),
  z.string().trim().regex(MONEY, "Enter an amount like 250 or 250.50"),
]);
const isoDate = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date")]);

/** Value of the "Unit" select when the line is bought in the product's base unit. */
const BASE_UNIT = "base";

/** Packagings the product can be bought in. */
const purchasable = (p: PickedProduct | null | undefined) =>
  (p?.packagings ?? []).filter((pk) => pk.canPurchase);

/** The chosen packaging of a line, or null for the base unit. */
function linePackaging(product: PickedProduct | null | undefined, packagingId: string | undefined) {
  if (!packagingId || packagingId === BASE_UNIT) return null;
  return purchasable(product).find((pk) => pk.id === packagingId) ?? null;
}

/** Base units in `quantity` of the chosen unit (3 dp, like the server). */
function baseQuantity(quantity: string, packaging: ProductPackaging | null): number {
  return Number((Number(quantity) * Number(packaging?.factor ?? 1)).toFixed(3));
}

/** Suggested cost of one chosen unit: the packaging's own price, else the base price × factor. */
function suggestedCost(product: PickedProduct, packaging: ProductPackaging | null): string {
  if (!packaging) return product.purchasePrice ?? "";
  if (packaging.purchasePrice) return packaging.purchasePrice;
  if (!product.purchasePrice) return "";
  return String(Number((Number(product.purchasePrice) * Number(packaging.factor)).toFixed(4)));
}

const lineSchema = z
  .object({
    product: z.custom<PickedProduct | null>().refine((p) => Boolean(p), "Choose a product"),
    /** The product's own VAT rate, used for the estimate when no rate is entered. */
    defaultTaxRate: z.string().nullable(),
    /** A packaging id, or BASE_UNIT. Quantity and unit cost are in this unit. */
    packagingId: z.string(),
    quantity: z
      .string()
      .trim()
      .regex(QTY, "Up to 3 decimals")
      .refine((v) => Number(v) > 0, "Must be more than 0"),
    unitCost: z.string().trim().regex(COST, "Up to 4 decimals"),
    discountAmount: optionalMoney,
    taxRate: z.union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(RATE, "A percentage")
        .refine((v) => Number(v) <= 100, "At most 100%"),
    ]),
  })
  .superRefine((line, ctx) => {
    const packaging = linePackaging(line.product, line.packagingId);
    if (
      line.product &&
      !line.product.unit.allowDecimal &&
      !Number.isInteger(baseQuantity(line.quantity, packaging))
    )
      ctx.addIssue({
        code: "custom",
        path: ["quantity"],
        message: packaging
          ? `Must come to whole ${line.product.unit.abbreviation || "units"}`
          : "Whole units only",
      });
    if (
      line.discountAmount &&
      QTY.test(line.quantity) &&
      COST.test(line.unitCost) &&
      toCents(line.discountAmount) > grossCents(line)
    )
      ctx.addIssue({
        code: "custom",
        path: ["discountAmount"],
        message: "More than the line value",
      });
  });

const schema = z
  .object({
    supplier: z.custom<PickedSupplier | null>().refine((s) => Boolean(s), "Choose a supplier"),
    branchId: z.string().min(1, "Choose the receiving branch"),
    expectedDate: isoDate,
    supplierInvoiceNumber: z.string().trim().max(100, "At most 100 characters"),
    supplierInvoiceDate: isoDate,
    shippingCost: optionalMoney,
    otherCharges: optionalMoney,
    discountAmount: optionalMoney,
    note: z.string().trim().max(1000, "At most 1000 characters"),
    items: z
      .array(lineSchema)
      .min(1, "Add at least one product")
      .max(500, "At most 500 lines per order"),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.items.forEach((line, i) => {
      if (!line.product) return;
      if (seen.has(line.product.id))
        ctx.addIssue({
          code: "custom",
          path: ["items", i, "product"],
          message: "Already on this order",
        });
      seen.add(line.product.id);
    });
    const est = estimate(v);
    if (
      toCents(v.discountAmount) >
      est.subtotal + toCents(v.shippingCost) + toCents(v.otherCharges)
    )
      ctx.addIssue({
        code: "custom",
        path: ["discountAmount"],
        message: "Order discount can't exceed the order value",
      });
  });

type Values = z.infer<typeof schema>;
type LineValues = Values["items"][number];

function grossCents(line: Pick<LineValues, "quantity" | "unitCost">): number {
  const q = Number(line.quantity);
  const c = Number(line.unitCost);
  return Number.isFinite(q) && Number.isFinite(c) ? Math.round(q * c * 100) : 0;
}

/** Client-side estimate of the totals; the server calculates the real figures. */
function estimate(v: Pick<Values, "items" | "shippingCost" | "otherCharges" | "discountAmount">) {
  let subtotal = 0;
  let tax = 0;
  let taxKnown = true;
  for (const line of v.items) {
    const net = Math.max(grossCents(line) - toCents(line.discountAmount), 0);
    subtotal += net;
    const rate = line.taxRate || line.defaultTaxRate;
    if (rate === null || rate === "") {
      if (line.product) taxKnown = false;
    } else tax += Math.round((net * Number(rate)) / 100);
  }
  const total =
    subtotal + tax + toCents(v.shippingCost) + toCents(v.otherCharges) - toCents(v.discountAmount);
  return { subtotal, tax, taxKnown, total };
}

const emptyLine = (): LineValues => ({
  product: null,
  defaultTaxRate: null,
  packagingId: BASE_UNIT,
  quantity: "1",
  unitCost: "",
  discountAmount: "",
  taxRate: "",
});

const nonZero = (v: string) => (Number(v) > 0 ? v : "");

function toValues(
  p: Purchase | undefined,
  branchId: string,
  supplier: PickedSupplier | null,
): Values {
  if (!p)
    return {
      supplier,
      branchId,
      expectedDate: "",
      supplierInvoiceNumber: "",
      supplierInvoiceDate: "",
      shippingCost: "",
      otherCharges: "",
      discountAmount: "",
      note: "",
      items: [emptyLine()],
    };
  return {
    supplier: p.supplier,
    branchId: p.branch.id,
    expectedDate: p.expectedDate ?? "",
    supplierInvoiceNumber: p.supplierInvoiceNumber ?? "",
    supplierInvoiceDate: p.supplierInvoiceDate ?? "",
    shippingCost: nonZero(p.totals.shippingCost),
    otherCharges: nonZero(p.totals.otherCharges),
    discountAmount: nonZero(p.totals.discountAmount),
    note: p.note ?? "",
    items: p.items.map((i) => {
      // Restore the packaging the line was ordered in, if it can still be bought that way.
      const packaging = i.packaging?.id
        ? i.product.packagings.find((pk) => pk.id === i.packaging!.id)
        : undefined;
      return {
        // Lines of a saved order: only the parts the form needs are known.
        product: {
          id: i.product.id,
          name: i.product.name,
          sku: i.product.sku,
          barcode: null,
          unit: i.product.unit,
          purchasePrice: i.unitCost,
          trackBatches: i.product.trackBatches,
          trackExpiry: i.product.trackExpiry,
          packagings: i.product.packagings.map((pk): ProductPackaging => ({
            ...pk,
            barcode: null,
            sellingPrice: null,
            effectiveSellingPrice: "0",
            canSell: false,
            canPurchase: true,
          })),
        },
        defaultTaxRate: i.taxRate,
        packagingId: packaging?.id ?? BASE_UNIT,
        quantity: packaging ? i.packageQuantityOrdered : i.quantityOrdered,
        unitCost: packaging ? i.packageUnitCost : i.unitCost,
        discountAmount: nonZero(i.discountAmount),
        taxRate: i.taxRate,
      };
    }),
  };
}

function toInput(v: Values): PurchaseInput {
  return {
    supplierId: v.supplier!.id,
    branchId: v.branchId,
    ...(v.expectedDate ? { expectedDate: v.expectedDate } : {}),
    supplierInvoiceNumber: v.supplierInvoiceNumber || null,
    supplierInvoiceDate: v.supplierInvoiceDate || null,
    shippingCost: v.shippingCost || "0",
    otherCharges: v.otherCharges || "0",
    discountAmount: v.discountAmount || "0",
    note: v.note || null,
    items: v.items.map((l): PurchaseLineInput => ({
      productId: l.product!.id,
      ...(linePackaging(l.product, l.packagingId) ? { packagingId: l.packagingId } : {}),
      quantity: l.quantity,
      unitCost: l.unitCost,
      discountAmount: l.discountAmount || "0",
      ...(l.taxRate ? { taxRate: l.taxRate } : {}),
    })),
  };
}

const ITEM_FIELDS = ["packagingId", "quantity", "unitCost", "discountAmount", "taxRate"] as const;

/** Create a draft purchase order, or edit one that is still a draft. */
export function PurchaseForm({
  purchase,
  initialSupplier = null,
}: {
  purchase?: Purchase;
  /** Pre-selected supplier for a new order (from the supplier page). */
  initialSupplier?: PickedSupplier | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { branchId: activeBranchId, branches } = useActiveBranch();
  const defaultBranchId = useAuthStore((s) => s.user?.defaultBranchId ?? null);
  const [formError, setFormError] = useState<string | null>(null);
  const editing = Boolean(purchase);

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: toValues(
      purchase,
      activeBranchId ?? defaultBranchId ?? branches[0]?.id ?? "",
      initialSupplier,
    ),
    resetOptions: { keepDirtyValues: true },
  });
  const lines = useFieldArray({ control: form.control, name: "items" });
  const watched = useWatch({ control: form.control });
  const totals = estimate({
    items: (watched.items ?? []) as LineValues[],
    shippingCost: watched.shippingCost ?? "",
    otherCharges: watched.otherCharges ?? "",
    discountAmount: watched.discountAmount ?? "",
  });
  const chosenIds = (watched.items ?? []).flatMap((l) => (l?.product?.id ? [l.product.id] : []));

  const save = useMutation({
    mutationFn: (v: Values) => {
      const input = toInput(v);
      if (!purchase) return purchasesApi.create(input);
      const { branchId: _branch, ...update } = input;
      void _branch;
      return purchasesApi.update(purchase.id, update);
    },
    meta: { silent: true },
    onSuccess: (saved) => {
      queryClient.setQueryData(["purchase", saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ["purchases"] });
      toast.success(
        editing ? `${saved.purchaseNumber} saved` : `Draft ${saved.purchaseNumber} created`,
        { description: `Total ${formatMoney(saved.totals.grandTotal)}` },
      );
      router.replace(`/purchases/view/?id=${saved.id}`);
    },
    onError: (e) => {
      const fields = [
        "supplierId",
        "branchId",
        "expectedDate",
        "supplierInvoiceNumber",
        "supplierInvoiceDate",
        "shippingCost",
        "otherCharges",
        "discountAmount",
        "note",
        ...lines.fields.flatMap((_, i) => ITEM_FIELDS.map((f) => `items.${i}.${f}`)),
      ] as Parameters<typeof applyApiError<Values>>[2];
      setFormError(applyApiError(e, form.setError, fields));
    },
  });

  const submit = form.handleSubmit((v) => {
    setFormError(null);
    save.mutate(v);
  });

  const itemsError =
    form.formState.errors.items?.root?.message ?? form.formState.errors.items?.message;

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <FormAlert message={formError} />
      <fieldset disabled={save.isPending} className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Order</CardTitle>
              <CardDescription>
                Who you&apos;re buying from and where it will be delivered.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                <Controller
                  control={form.control}
                  name="supplier"
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="purchase-supplier">Supplier</FieldLabel>
                      <SupplierPicker
                        id="purchase-supplier"
                        value={field.value}
                        onChange={field.onChange}
                        invalid={fieldState.invalid}
                      />
                      <FieldError errors={[fieldState.error]} />
                    </Field>
                  )}
                />
                <SelectField
                  control={form.control}
                  name="branchId"
                  label="Receiving branch"
                  disabled={editing}
                  options={branches.map((b) => ({ value: b.id, label: b.name }))}
                  placeholder="Choose a branch"
                  description={editing ? "The branch can't be changed after creating." : undefined}
                />
                <TextField
                  control={form.control}
                  name="expectedDate"
                  label="Expected delivery (optional)"
                  type="date"
                  min={editing ? undefined : businessToday()}
                />
                <TextField
                  control={form.control}
                  name="supplierInvoiceNumber"
                  label="Supplier invoice no. (optional)"
                  maxLength={100}
                />
                <TextField
                  control={form.control}
                  name="supplierInvoiceDate"
                  label="Supplier invoice date (optional)"
                  type="date"
                />
                <TextField
                  control={form.control}
                  name="note"
                  label="Note (optional)"
                  multiline
                  maxLength={1000}
                  className="sm:col-span-2"
                />
              </FieldGroup>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Products</CardTitle>
              <CardDescription>
                Quantity and cost are in the chosen unit (e.g. per crate) and exclude VAT. Leave VAT
                empty to use each product&apos;s own rate.
              </CardDescription>
              <CardAction>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => lines.append(emptyLine())}
                >
                  <PackagePlus /> Add line
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-3">
              {itemsError && <FieldError>{itemsError}</FieldError>}
              {lines.fields.length === 0 && (
                <EmptyState
                  title="No products yet"
                  description="Add the products you're ordering."
                  action={
                    <Button type="button" onClick={() => lines.append(emptyLine())}>
                      <PackagePlus /> Add line
                    </Button>
                  }
                />
              )}
              {lines.fields.map((line, index) => (
                <LineEditor
                  key={line.id}
                  index={index}
                  form={form}
                  excludeIds={chosenIds}
                  onRemove={lines.fields.length > 1 ? () => lines.remove(index) : undefined}
                />
              ))}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Charges</CardTitle>
              <CardDescription>
                Spread across the lines by value into each product&apos;s landed cost.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <TextField
                  control={form.control}
                  name="shippingCost"
                  label="Shipping"
                  inputMode="decimal"
                  prefix={CURRENCY.symbol}
                  placeholder="0.00"
                />
                <TextField
                  control={form.control}
                  name="otherCharges"
                  label="Other charges"
                  inputMode="decimal"
                  prefix={CURRENCY.symbol}
                  placeholder="0.00"
                />
                <TextField
                  control={form.control}
                  name="discountAmount"
                  label="Order discount"
                  inputMode="decimal"
                  prefix={CURRENCY.symbol}
                  placeholder="0.00"
                />
              </FieldGroup>
            </CardContent>
          </Card>
          <Card className="lg:sticky lg:top-20">
            <CardHeader>
              <CardTitle>Estimated total</CardTitle>
              <CardDescription>Final figures are calculated when you save.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="space-y-2 text-sm">
                <Row label="Subtotal" value={formatMoney(fromCents(totals.subtotal))} />
                <Row
                  label="VAT"
                  value={
                    totals.taxKnown
                      ? formatMoney(fromCents(totals.tax))
                      : `${formatMoney(fromCents(totals.tax))} +`
                  }
                />
                {toCents(watched.shippingCost) + toCents(watched.otherCharges) > 0 && (
                  <Row
                    label="Charges"
                    value={formatMoney(
                      fromCents(toCents(watched.shippingCost) + toCents(watched.otherCharges)),
                    )}
                  />
                )}
                {toCents(watched.discountAmount) > 0 && (
                  <Row
                    label="Discount"
                    value={`-${formatMoney(fromCents(toCents(watched.discountAmount)))}`}
                  />
                )}
                <Row label="Total" value={formatMoney(fromCents(totals.total))} strong />
              </dl>
              {!totals.taxKnown && (
                <p className="text-xs text-muted-foreground">
                  VAT for some lines uses the product&apos;s rate and is added when saved.
                </p>
              )}
              <Button type="submit" className="w-full" disabled={save.isPending}>
                {save.isPending ? <Spinner aria-hidden="true" /> : <Save />}
                {editing ? "Save draft" : "Create draft"}
              </Button>
            </CardContent>
          </Card>
        </div>
      </fieldset>
    </form>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={
        strong ? "flex justify-between border-t pt-2 font-semibold" : "flex justify-between"
      }
    >
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function LineEditor({
  index,
  form,
  excludeIds,
  onRemove,
}: {
  index: number;
  form: ReturnType<typeof useForm<Values>>;
  excludeIds: string[];
  onRemove?: () => void;
}) {
  const [product, packagingId, quantity, unitCost, discount] = useWatch({
    control: form.control,
    name: [
      `items.${index}.product`,
      `items.${index}.packagingId`,
      `items.${index}.quantity`,
      `items.${index}.unitCost`,
      `items.${index}.discountAmount`,
    ],
  });
  const net = Math.max(grossCents({ quantity, unitCost }) - toCents(discount), 0);
  const baseUnit = product?.unit.abbreviation || "units";
  const packaging = linePackaging(product, packagingId);
  const packagings = purchasable(product);
  const unitLabel = packaging ? packaging.name : product?.unit.abbreviation;
  const conversion =
    packaging && Number(quantity) > 0
      ? [
          `= ${formatQuantity(baseQuantity(quantity, packaging))} ${baseUnit}`,
          ...(unitCost && Number.isFinite(Number(unitCost))
            ? [`${formatMoney(Number(unitCost) / Number(packaging.factor))} per ${baseUnit}`]
            : []),
        ].join(" · ")
      : null;

  /** Switches the line's unit and suggests the matching cost. */
  function chooseUnit(next: string, p: PickedProduct | null = product) {
    form.setValue(`items.${index}.packagingId`, next, { shouldDirty: true });
    if (!p) return;
    const cost = suggestedCost(p, linePackaging(p, next));
    if (cost) form.setValue(`items.${index}.unitCost`, cost, { shouldValidate: true });
    if (form.formState.isSubmitted) void form.trigger(`items.${index}.quantity`);
  }

  return (
    <div className="rounded-lg border p-3">
      <div className="grid gap-3 sm:grid-cols-6">
        <Controller
          control={form.control}
          name={`items.${index}.product`}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="sm:col-span-6">
              <FieldLabel htmlFor={`line-${index}-product`}>Product {index + 1}</FieldLabel>
              <div className="flex gap-2">
                <ProductPicker
                  id={`line-${index}-product`}
                  value={field.value}
                  invalid={fieldState.invalid}
                  excludeIds={excludeIds.filter((id) => id !== field.value?.id)}
                  onChange={(p) => {
                    field.onChange(p);
                    const rate = (p as Partial<Product>).taxCategory?.rate ?? null;
                    form.setValue(`items.${index}.defaultTaxRate`, rate);
                    // Default to the usual purchase packaging (e.g. crates) when there is one.
                    const preferred = purchasable(p).find((pk) => pk.isDefaultPurchase);
                    chooseUnit(preferred?.id ?? BASE_UNIT, p);
                  }}
                  className="min-w-0 flex-1"
                />
                {onRemove && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onRemove}
                    aria-label={`Remove line ${index + 1}`}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        <Controller
          control={form.control}
          name={`items.${index}.packagingId`}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="sm:col-span-2">
              <FieldLabel htmlFor={`line-${index}-unit`}>Unit</FieldLabel>
              <Select
                value={field.value || BASE_UNIT}
                onValueChange={(v) => chooseUnit(v)}
                disabled={!product || packagings.length === 0}
              >
                <SelectTrigger
                  id={`line-${index}-unit`}
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                  onBlur={field.onBlur}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={BASE_UNIT}>
                    {product?.unit.name || product?.unit.abbreviation || "Single unit"}
                  </SelectItem>
                  {packagings.map((pk) => (
                    <SelectItem key={pk.id} value={pk.id}>
                      {pk.name} ({formatQuantity(pk.factor)} {baseUnit})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        <TextField
          control={form.control}
          name={`items.${index}.quantity`}
          label="Quantity"
          inputMode="decimal"
          suffix={unitLabel || undefined}
          className="sm:col-span-2"
        />
        <TextField
          control={form.control}
          name={`items.${index}.unitCost`}
          label={packaging ? `Cost per ${packaging.name}` : "Unit cost"}
          inputMode="decimal"
          prefix={CURRENCY.symbol}
          placeholder="0.00"
          className="sm:col-span-2"
        />
        <TextField
          control={form.control}
          name={`items.${index}.discountAmount`}
          label="Discount"
          inputMode="decimal"
          prefix={CURRENCY.symbol}
          placeholder="0.00"
          className="sm:col-span-3"
        />
        <TextField
          control={form.control}
          name={`items.${index}.taxRate`}
          label="VAT"
          inputMode="decimal"
          suffix="%"
          placeholder={form.getValues(`items.${index}.defaultTaxRate`) ?? "Auto"}
          className="sm:col-span-3"
        />
      </div>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span className="tabular-nums">{conversion}</span>
        <span>
          Line value (excl. VAT):{" "}
          <span className="font-medium text-foreground tabular-nums">
            {formatMoney(fromCents(net))}
          </span>
        </span>
      </div>
    </div>
  );
}
