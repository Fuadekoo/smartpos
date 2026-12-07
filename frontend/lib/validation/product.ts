import { z } from "zod";
import type { Product, ProductInput } from "@/lib/api/catalog";
import { barcodeProblem } from "@/lib/barcode";

const money = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount like 45 or 45.50");
const cost = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,4})?$/, "Enter a cost with up to 4 decimals");
const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,11}(\.\d{1,3})?$/, "Enter a quantity with up to 3 decimals");
const optional = <T extends z.ZodTypeAny>(schema: T) => z.union([z.literal(""), schema]);

/** One bulk packaging row (Crate = 24 bottles). */
export const packagingRowSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, "Name it, e.g. Crate").max(50),
  factor: quantity.refine((v) => Number(v) > 1, "A package holds more than one unit"),
  barcode: z
    .string()
    .trim()
    .superRefine((code, ctx) => {
      const problem = code ? barcodeProblem(code) : null;
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
  sellingPrice: optional(money),
  purchasePrice: optional(cost),
  canSell: z.boolean(),
  canPurchase: z.boolean(),
  isDefaultPurchase: z.boolean(),
});

export type PackagingRow = z.infer<typeof packagingRowSchema>;

/** Mirrors the API's product rules so mistakes show before saving. */
export const productSchema = z
  .object({
    name: z.string().trim().min(1, "Enter the product name").max(200),
    sku: optional(
      z
        .string()
        .trim()
        .min(2, "At least 2 characters")
        .max(64)
        .regex(/^[A-Za-z0-9._-]+$/, "Letters, digits, dots, dashes and underscores only"),
    ),
    barcode: z
      .string()
      .trim()
      .superRefine((code, ctx) => {
        const problem = code ? barcodeProblem(code) : null;
        if (problem) ctx.addIssue({ code: "custom", message: problem });
      }),
    generateBarcode: z.boolean(),
    description: z.string().max(5000),
    categoryId: z.string().min(1, "Choose a category"),
    brandId: z.string(),
    unitId: z.string().min(1, "Choose a unit"),
    /** "default" = the default tax category, "none" = no tax, otherwise an id. */
    taxCategoryId: z.string(),
    purchasePrice: optional(cost),
    sellingPrice: money,
    wholesalePrice: optional(money),
    wholesaleMinQty: optional(quantity),
    minStockLevel: optional(quantity),
    reorderQuantity: optional(quantity),
    // An uploaded image ("/uploads/products/<id>.webp") or, for older products, an http(s) address.
    imageUrl: optional(
      z.union(
        [
          z.string().regex(/^\/uploads\/products\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/),
          z.url({ protocol: /^https?$/ }).max(500),
        ],
        { error: "Upload the image again" },
      ),
    ),
    trackExpiry: z.boolean(),
    trackBatches: z.boolean(),
    isActive: z.boolean(),
    packagings: z.array(packagingRowSchema).max(10, "Up to 10 packagings"),
  })
  .refine((v) => !(v.barcode && v.generateBarcode), {
    path: ["generateBarcode"],
    message: "Enter a barcode or generate one, not both",
  })
  .refine((v) => Boolean(v.wholesalePrice) === Boolean(v.wholesaleMinQty), {
    path: ["wholesaleMinQty"],
    message: "Wholesale price and minimum quantity go together",
  })
  .refine((v) => !v.wholesalePrice || Number(v.wholesalePrice) <= Number(v.sellingPrice), {
    path: ["wholesalePrice"],
    message: "Wholesale price is usually below the selling price",
  })
  .superRefine((v, ctx) => {
    const names = new Set<string>();
    const barcodes = new Set<string>();
    v.packagings.forEach((p, i) => {
      const name = p.name.trim().toLowerCase();
      if (name && names.has(name)) {
        ctx.addIssue({ code: "custom", path: ["packagings", i, "name"], message: "Already used" });
      }
      names.add(name);
      const code = p.barcode.trim();
      if (code && (barcodes.has(code) || code === v.barcode.trim())) {
        ctx.addIssue({
          code: "custom",
          path: ["packagings", i, "barcode"],
          message: "Needs its own barcode, different from the single item",
        });
      }
      if (code) barcodes.add(code);
    });
  });

export type ProductValues = z.infer<typeof productSchema>;

export const EMPTY_PRODUCT: ProductValues = {
  name: "",
  sku: "",
  barcode: "",
  generateBarcode: false,
  description: "",
  categoryId: "",
  brandId: "none",
  unitId: "",
  taxCategoryId: "default",
  purchasePrice: "",
  sellingPrice: "",
  wholesalePrice: "",
  wholesaleMinQty: "",
  minStockLevel: "",
  reorderQuantity: "",
  imageUrl: "",
  trackExpiry: false,
  trackBatches: false,
  isActive: true,
  packagings: [],
};

/** Removes trailing zeros the API adds ("12.500" → "12.5") for friendlier editing. */
function plain(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

export function productToValues(p: Product): ProductValues {
  return {
    name: p.name,
    sku: p.sku,
    barcode: p.barcode ?? "",
    generateBarcode: false,
    description: p.description ?? "",
    categoryId: p.category.id,
    brandId: p.brand?.id ?? "none",
    unitId: p.unit.id,
    taxCategoryId: p.taxCategory?.id ?? "none",
    purchasePrice: plain(p.purchasePrice),
    sellingPrice: p.sellingPrice,
    wholesalePrice: p.wholesalePrice ?? "",
    wholesaleMinQty: plain(p.wholesaleMinQty),
    minStockLevel: plain(p.minStockLevel),
    reorderQuantity: plain(p.reorderQuantity),
    imageUrl: p.imageUrl ?? "",
    trackExpiry: p.trackExpiry,
    trackBatches: p.trackBatches,
    isActive: p.isActive,
    packagings: (p.packagings ?? []).map((pk) => ({
      id: pk.id,
      name: pk.name,
      factor: plain(pk.factor),
      barcode: pk.barcode ?? "",
      sellingPrice: pk.sellingPrice ?? "",
      purchasePrice: plain(pk.purchasePrice),
      canSell: pk.canSell,
      canPurchase: pk.canPurchase,
      isDefaultPurchase: pk.isDefaultPurchase,
    })),
  };
}

const blankToNull = (v: string) => (v.trim() === "" ? null : v.trim());

/** Form values → API body. `fields` limits the body to changed fields (updates). */
export function valuesToInput(
  v: ProductValues,
  fields?: ReadonlySet<keyof ProductValues>,
): Partial<ProductInput> {
  const all: Partial<ProductInput> = {
    name: v.name.trim(),
    ...(v.sku ? { sku: v.sku.toUpperCase() } : {}),
    barcode: blankToNull(v.barcode),
    ...(v.generateBarcode ? { generateBarcode: true, barcode: undefined } : {}),
    description: blankToNull(v.description),
    categoryId: v.categoryId,
    brandId: v.brandId === "none" ? null : v.brandId,
    unitId: v.unitId,
    ...(v.taxCategoryId === "default"
      ? {}
      : { taxCategoryId: v.taxCategoryId === "none" ? null : v.taxCategoryId }),
    ...(v.purchasePrice ? { purchasePrice: v.purchasePrice } : {}),
    sellingPrice: v.sellingPrice,
    wholesalePrice: blankToNull(v.wholesalePrice),
    wholesaleMinQty: blankToNull(v.wholesaleMinQty),
    ...(v.minStockLevel ? { minStockLevel: v.minStockLevel } : {}),
    reorderQuantity: blankToNull(v.reorderQuantity),
    imageUrl: blankToNull(v.imageUrl),
    trackExpiry: v.trackExpiry,
    trackBatches: v.trackBatches,
    isActive: v.isActive,
    packagings: v.packagings.map((p) => ({
      ...(p.id ? { id: p.id } : {}),
      name: p.name.trim(),
      factor: p.factor.trim(),
      barcode: blankToNull(p.barcode),
      sellingPrice: blankToNull(p.sellingPrice),
      ...(p.purchasePrice.trim() ? { purchasePrice: p.purchasePrice.trim() } : {}),
      canSell: p.canSell,
      canPurchase: p.canPurchase,
      isDefaultPurchase: p.isDefaultPurchase,
    })),
  };
  if (!fields) {
    // Create: drop nulls the API would treat as "clear" anyway.
    return Object.fromEntries(
      Object.entries(all).filter(
        ([, value]) =>
          value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0),
      ),
    );
  }
  const body: Record<string, unknown> = {};
  for (const field of fields) {
    if (field === "generateBarcode" && v.generateBarcode) body.generateBarcode = true;
    else if (field === "wholesalePrice" || field === "wholesaleMinQty") {
      // These two must always travel together.
      body.wholesalePrice = all.wholesalePrice;
      body.wholesaleMinQty = all.wholesaleMinQty;
    } else if (field in all) body[field] = all[field as keyof ProductInput];
  }
  if (fields.has("taxCategoryId") && v.taxCategoryId !== "default") {
    body.taxCategoryId = v.taxCategoryId === "none" ? null : v.taxCategoryId;
  }
  return body as Partial<ProductInput>;
}
