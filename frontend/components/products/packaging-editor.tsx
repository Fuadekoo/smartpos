"use client";

import { Boxes, PackagePlus, Trash2 } from "lucide-react";
import { type Control, Controller, useFieldArray, useWatch } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CURRENCY, formatMoney } from "@/lib/format";
import type { PackagingRow, ProductValues } from "@/lib/validation/product";

const PRESETS = [
  { name: "Crate", factor: "24" },
  { name: "Carton", factor: "12" },
  { name: "Pack", factor: "6" },
  { name: "Dozen", factor: "12" },
];

const blank = (name = "", factor = ""): PackagingRow => ({
  name,
  factor,
  barcode: "",
  sellingPrice: "",
  purchasePrice: "",
  canSell: true,
  canPurchase: true,
  isDefaultPurchase: false,
});

/**
 * Bulk packagings of a product (Crate = 24 bottles, Carton = 12 pcs). Stock is
 * always counted in the base unit; a packaging is bought or sold as `factor`
 * base units at once.
 */
export function PackagingEditor({
  control,
  unitLabel,
  showCost,
  allowDecimal,
}: {
  control: Control<ProductValues>;
  /** Base unit, e.g. "pcs" or "bottle". */
  unitLabel: string;
  showCost: boolean;
  allowDecimal: boolean;
}) {
  const { fields, append, remove, update } = useFieldArray({
    control,
    name: "packagings",
    keyName: "key",
  });
  const [rows, basePrice, baseCost] = useWatch({
    control,
    name: ["packagings", "sellingPrice", "purchasePrice"],
  });

  const setDefaultPurchase = (index: number, on: boolean) => {
    rows.forEach((row, i) => {
      const next = i === index ? on : false;
      if (row.isDefaultPurchase !== next) update(i, { ...row, isDefaultPurchase: next });
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Boxes className="size-4 text-muted-foreground" aria-hidden="true" />
          Packaging
          {fields.length > 0 && <Badge variant="secondary">{fields.length}</Badge>}
        </CardTitle>
        <CardDescription>
          Buy or sell in crates, cartons or packs. Stock is always counted in{" "}
          <strong>{unitLabel}</strong>: receiving 5 crates of 24 adds 120 {unitLabel}, and selling a
          crate takes 24 off the shelf.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {fields.length === 0 && (
          <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
            Sold and bought one {unitLabel} at a time. Add a packaging if suppliers deliver it in
            crates, cartons or packs.
          </p>
        )}

        {fields.map((field, index) => {
          const row = rows[index] ?? blank();
          const factor = Number(row.factor);
          const validFactor = Number.isFinite(factor) && factor > 1;
          const derivedPrice = validFactor && basePrice ? Number(basePrice) * factor : null;
          const packPrice = row.sellingPrice ? Number(row.sellingPrice) : derivedPrice;
          const perUnit = packPrice !== null && validFactor ? packPrice / factor : null;
          const saving = perUnit !== null && basePrice ? 1 - perUnit / Number(basePrice) : null;
          const derivedCost = validFactor && baseCost ? Number(baseCost) * factor : null;
          return (
            <div key={field.key} className="space-y-3 rounded-xl border p-4">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                <Controller
                  control={control}
                  name={`packagings.${index}.name`}
                  render={({ field: f, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor={`pk-${index}-name`}>Name</FieldLabel>
                      <Input
                        {...f}
                        id={`pk-${index}-name`}
                        placeholder="Crate"
                        maxLength={50}
                        aria-invalid={fieldState.invalid}
                      />
                      <FieldError errors={[fieldState.error]} />
                    </Field>
                  )}
                />
                <Controller
                  control={control}
                  name={`packagings.${index}.factor`}
                  render={({ field: f, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor={`pk-${index}-factor`}>Contains</FieldLabel>
                      <InputGroup>
                        <InputGroupInput
                          {...f}
                          id={`pk-${index}-factor`}
                          inputMode={allowDecimal ? "decimal" : "numeric"}
                          placeholder="24"
                          aria-invalid={fieldState.invalid}
                        />
                        <InputGroupAddon align="inline-end">
                          <InputGroupText>{unitLabel}</InputGroupText>
                        </InputGroupAddon>
                      </InputGroup>
                      <FieldError errors={[fieldState.error]} />
                    </Field>
                  )}
                />
                <div className="flex items-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => remove(index)}
                    aria-label={`Remove ${row.name || "packaging"}`}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <Controller
                  control={control}
                  name={`packagings.${index}.barcode`}
                  render={({ field: f, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor={`pk-${index}-barcode`}>Package barcode</FieldLabel>
                      <Input
                        {...f}
                        id={`pk-${index}-barcode`}
                        inputMode="numeric"
                        placeholder="Optional"
                        aria-invalid={fieldState.invalid}
                      />
                      <FieldError errors={[fieldState.error]} />
                    </Field>
                  )}
                />
                <Controller
                  control={control}
                  name={`packagings.${index}.sellingPrice`}
                  render={({ field: f, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor={`pk-${index}-price`}>
                        Price per {row.name || "package"}
                      </FieldLabel>
                      <InputGroup>
                        <InputGroupAddon>
                          <InputGroupText>{CURRENCY.symbol}</InputGroupText>
                        </InputGroupAddon>
                        <InputGroupInput
                          {...f}
                          id={`pk-${index}-price`}
                          inputMode="decimal"
                          placeholder={derivedPrice !== null ? derivedPrice.toFixed(2) : "Auto"}
                          aria-invalid={fieldState.invalid}
                        />
                      </InputGroup>
                      <FieldError errors={[fieldState.error]} />
                    </Field>
                  )}
                />
                {showCost && (
                  <Controller
                    control={control}
                    name={`packagings.${index}.purchasePrice`}
                    render={({ field: f, fieldState }) => (
                      <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={`pk-${index}-cost`}>
                          Cost per {row.name || "package"}
                        </FieldLabel>
                        <InputGroup>
                          <InputGroupAddon>
                            <InputGroupText>{CURRENCY.symbol}</InputGroupText>
                          </InputGroupAddon>
                          <InputGroupInput
                            {...f}
                            id={`pk-${index}-cost`}
                            inputMode="decimal"
                            placeholder={derivedCost !== null ? derivedCost.toFixed(2) : "Optional"}
                            aria-invalid={fieldState.invalid}
                          />
                        </InputGroup>
                        <FieldError errors={[fieldState.error]} />
                      </Field>
                    )}
                  />
                )}
              </div>

              {validFactor && (
                <p className="text-xs text-muted-foreground">
                  1 {row.name || "package"} = {row.factor} {unitLabel}
                  {perUnit !== null && (
                    <>
                      {" · "}
                      {formatMoney(perUnit.toFixed(2))} per {unitLabel}
                      {saving !== null && saving > 0.0005 && (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          {" "}
                          ({(saving * 100).toFixed(1)}% less than buying singly)
                        </span>
                      )}
                    </>
                  )}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-3">
                <Controller
                  control={control}
                  name={`packagings.${index}.canSell`}
                  render={({ field: f }) => (
                    <div className="flex items-center gap-2">
                      <Switch
                        id={`pk-${index}-sell`}
                        checked={f.value}
                        onCheckedChange={f.onChange}
                      />
                      <Label htmlFor={`pk-${index}-sell`}>Sell at the till</Label>
                    </div>
                  )}
                />
                <Controller
                  control={control}
                  name={`packagings.${index}.canPurchase`}
                  render={({ field: f }) => (
                    <div className="flex items-center gap-2">
                      <Switch
                        id={`pk-${index}-buy`}
                        checked={f.value}
                        onCheckedChange={f.onChange}
                      />
                      <Label htmlFor={`pk-${index}-buy`}>Buy from suppliers</Label>
                    </div>
                  )}
                />
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`pk-${index}-default`}
                    checked={row.isDefaultPurchase}
                    disabled={!row.canPurchase}
                    onCheckedChange={(v) => setDefaultPurchase(index, v === true)}
                  />
                  <Label htmlFor={`pk-${index}-default`}>Default on purchase orders</Label>
                </div>
              </div>
            </div>
          );
        })}

        {fields.length < 10 && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => append(blank())}>
              <PackagePlus /> Add packaging
            </Button>
            <span className="text-xs text-muted-foreground">Quick add:</span>
            {PRESETS.filter(
              (p) => !rows.some((r) => r.name.toLowerCase() === p.name.toLowerCase()),
            ).map((p) => (
              <Button
                key={p.name}
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  append({ ...blank(p.name, p.factor), isDefaultPurchase: rows.length === 0 })
                }
              >
                {p.name} ×{p.factor}
              </Button>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
