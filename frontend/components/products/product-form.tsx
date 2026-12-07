"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { SelectField, SwitchField, TextField } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { PackagingEditor } from "@/components/products/packaging-editor";
import { ProductImageField } from "@/components/products/product-image-field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useCatalogOptions } from "@/hooks/use-catalog-options";
import { type Product, productsApi } from "@/lib/api/catalog";
import { CURRENCY, formatPercent } from "@/lib/format";
import { applyApiError } from "@/lib/forms";
import {
  EMPTY_PRODUCT,
  productSchema,
  productToValues,
  type ProductValues,
  valuesToInput,
} from "@/lib/validation/product";

const FIELDS = Object.keys(EMPTY_PRODUCT) as Array<keyof ProductValues>;

/** Create or edit a product. Updates send only the fields that changed. */
export function ProductForm({ product, canEdit }: { product?: Product; canEdit: boolean }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { categories, brands, units, taxCategories, loading } = useCatalogOptions();
  const [formError, setFormError] = useState<string | null>(null);
  const editing = Boolean(product);
  const showCost = !product || product.purchasePrice !== null;

  const form = useForm<ProductValues>({
    resolver: zodResolver(productSchema),
    values: product ? productToValues(product) : EMPTY_PRODUCT,
    resetOptions: { keepDirtyValues: true },
  });
  // formState is a lazy proxy: read here so react-hook-form tracks dirtiness for `submit` below.
  const { isDirty, dirtyFields } = form.formState;
  const [unitId, barcode] = useWatch({ control: form.control, name: ["unitId", "barcode"] });
  const unit = units.find((u) => u.id === unitId);

  const save = useMutation({
    mutationFn: (values: ProductValues) => {
      if (!product)
        return productsApi.create(
          valuesToInput(values) as Parameters<typeof productsApi.create>[0],
        );
      const dirty = new Set(FIELDS.filter((f) => dirtyFields[f]));
      return productsApi.update(product.id, valuesToInput(values, dirty));
    },
    meta: { silent: true },
    onSuccess: (saved) => {
      queryClient.setQueryData(["product", saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      toast.success(editing ? "Product saved" : `${saved.name} added`, {
        description: !editing && saved.barcode ? `Barcode ${saved.barcode}` : undefined,
      });
      if (editing) form.reset(productToValues(saved));
      else router.replace(`/products/edit/?id=${saved.id}`);
    },
    onError: (error) => setFormError(applyApiError(error, form.setError, FIELDS)),
  });

  const submit = form.handleSubmit((values) => {
    setFormError(null);
    if (editing && !isDirty) {
      toast.info("No changes to save");
      return;
    }
    save.mutate(values);
  });

  const categoryOptions = categories.map((c) => ({
    value: c.id,
    disabled: !c.isActive && c.id !== product?.category.id,
    label: <span style={{ paddingLeft: c.depth * 12 }}>{c.name}</span>,
  }));

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <FormAlert message={formError} />
      <fieldset disabled={!canEdit || save.isPending} className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Basics</CardTitle>
              <CardDescription>How the product appears on screens and receipts.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                <TextField
                  control={form.control}
                  name="name"
                  label="Name"
                  className="sm:col-span-2"
                  maxLength={200}
                  autoFocus={!editing}
                />
                <TextField
                  control={form.control}
                  name="sku"
                  label="SKU"
                  placeholder={editing ? undefined : "Generated if left empty"}
                  className="[&_input]:uppercase"
                  maxLength={64}
                  description={
                    editing ? "Changing the SKU affects scanning and imports." : undefined
                  }
                />
                <TextField
                  control={form.control}
                  name="barcode"
                  label="Barcode"
                  inputMode="text"
                  maxLength={64}
                  placeholder="Scan or type"
                />
                {!product?.barcode && !barcode && (
                  <SwitchField
                    control={form.control}
                    name="generateBarcode"
                    label="Generate an in-store barcode"
                    description="For loose or own-label items without a printed barcode (EAN-13 starting with 200)."
                    className="sm:col-span-2"
                  />
                )}
                <SelectField
                  control={form.control}
                  name="categoryId"
                  label="Category"
                  options={categoryOptions}
                  placeholder={loading ? "Loading…" : "Choose a category"}
                />
                <SelectField
                  control={form.control}
                  name="brandId"
                  label="Brand"
                  options={[
                    { value: "none", label: "No brand" },
                    ...brands.map((b) => ({ value: b.id, label: b.name, disabled: !b.isActive })),
                  ]}
                />
                <TextField
                  control={form.control}
                  name="description"
                  label="Description (optional)"
                  multiline
                  maxLength={5000}
                  className="sm:col-span-2"
                />
                <Controller
                  control={form.control}
                  name="imageUrl"
                  render={({ field, fieldState }) => (
                    <ProductImageField
                      value={field.value}
                      onChange={field.onChange}
                      error={fieldState.error}
                      className="sm:col-span-2"
                    />
                  )}
                />
              </FieldGroup>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Pricing and tax</CardTitle>
              <CardDescription>
                Prices the till uses. Special and member prices are set below.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                <TextField
                  control={form.control}
                  name="sellingPrice"
                  label="Selling price"
                  prefix={CURRENCY.symbol}
                  inputMode="decimal"
                  suffix={unit ? `per ${unit.abbreviation}` : undefined}
                />
                {showCost && (
                  <TextField
                    control={form.control}
                    name="purchasePrice"
                    label="Purchase cost"
                    prefix={CURRENCY.symbol}
                    inputMode="decimal"
                    description={
                      editing
                        ? "Updated automatically when stock is received."
                        : "Used until the first goods receipt."
                    }
                  />
                )}
                <SelectField
                  control={form.control}
                  name="taxCategoryId"
                  label="Tax"
                  options={[
                    ...(editing ? [] : [{ value: "default", label: "Default tax rate" }]),
                    { value: "none", label: "No tax (exempt)" },
                    ...taxCategories.map((t) => ({
                      value: t.id,
                      label: `${t.name} (${formatPercent(t.rate, 0)})`,
                      disabled: !t.isActive,
                    })),
                  ]}
                />
                <div className="hidden sm:block" />
                <TextField
                  control={form.control}
                  name="wholesalePrice"
                  label="Wholesale price (optional)"
                  prefix={CURRENCY.symbol}
                  inputMode="decimal"
                />
                <TextField
                  control={form.control}
                  name="wholesaleMinQty"
                  label="Wholesale from quantity"
                  inputMode="decimal"
                  suffix={unit?.abbreviation}
                  description="Buying at least this many gets the wholesale price."
                />
              </FieldGroup>
            </CardContent>
          </Card>
          <PackagingEditor
            control={form.control}
            unitLabel={unit?.abbreviation ?? "units"}
            showCost={showCost}
            allowDecimal={unit?.allowDecimal ?? false}
          />
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Stock</CardTitle>
              <CardDescription>How the product is counted and tracked.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <SelectField
                  control={form.control}
                  name="unitId"
                  label="Unit"
                  options={units.map((u) => ({
                    value: u.id,
                    label: `${u.name} (${u.abbreviation})${u.allowDecimal ? " · weighed" : ""}`,
                    disabled: !u.isActive,
                  }))}
                  placeholder={loading ? "Loading…" : "Choose a unit"}
                  description={
                    editing ? "Changing the unit doesn't convert existing stock." : undefined
                  }
                />
                <TextField
                  control={form.control}
                  name="minStockLevel"
                  label="Low-stock alert at"
                  inputMode="decimal"
                  suffix={unit?.abbreviation}
                  placeholder="0"
                />
                <TextField
                  control={form.control}
                  name="reorderQuantity"
                  label="Usual reorder quantity"
                  inputMode="decimal"
                  suffix={unit?.abbreviation}
                />
                <SwitchField
                  control={form.control}
                  name="trackExpiry"
                  label="Track expiry dates"
                  description="Sells earliest-expiring stock first and blocks expired batches."
                />
                <SwitchField
                  control={form.control}
                  name="trackBatches"
                  label="Track batches"
                  description="Record batch or lot numbers when receiving."
                />
                <SwitchField
                  control={form.control}
                  name="isActive"
                  label="Active"
                  description="Archived products can't be sold."
                />
              </FieldGroup>
            </CardContent>
          </Card>

          {canEdit && (
            <Button type="submit" size="lg" className="w-full" disabled={save.isPending}>
              {save.isPending ? <Spinner aria-hidden="true" /> : <Save />}
              {editing ? "Save changes" : "Add product"}
            </Button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
