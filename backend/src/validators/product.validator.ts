import { z } from 'zod';
import { LOCAL_PRODUCT_IMAGE } from '../constants/uploads.js';
import '../docs/registry.js';
import { validateBarcode } from '../utils/barcode.js';
import { buildListQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  costSchema,
  dateInput,
  moneySchema,
  optionalNullableString,
  quantitySchema,
  trimmedString,
  uuidSchema,
} from './common.validator.js';

export const PRICE_TYPES = ['RETAIL', 'WHOLESALE', 'SPECIAL', 'MEMBER'] as const;

export const skuSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .transform((value) => value.toUpperCase())
  .pipe(
    z
      .string()
      .regex(/^[A-Z0-9._-]+$/, 'SKU may contain letters, digits, dots, dashes and underscores'),
  );

export const barcodeSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const result = validateBarcode(value);
    if (!result.valid) ctx.addIssue({ code: 'custom', message: result.reason });
  });

const imageUrlSchema = z
  .union([
    z.string().regex(LOCAL_PRODUCT_IMAGE, 'Not an uploaded image path'),
    z.url({ protocol: /^https?$/ }).max(500),
  ])
  .nullable()
  .optional()
  .openapi({
    description:
      'Uploaded image path from POST /uploads/product-images (`/uploads/products/<id>.webp`), or a public http(s) URL',
  });

/** How a product is bought or sold in bulk (e.g. Crate = 24 bottles). */
export const packagingInputSchema = z
  .object({
    id: uuidSchema.optional().openapi({ description: 'Existing packaging to update; omit to add' }),
    name: trimmedString(50).openapi({ example: 'Crate' }),
    factor: quantitySchema
      .refine((v) => Number(v) > 1, 'A package must hold more than one unit')
      .openapi({ description: 'Base units in one package', example: '24' }),
    barcode: barcodeSchema.nullable().optional(),
    sellingPrice: moneySchema
      .nullable()
      .optional()
      .openapi({ description: 'Price of one whole package; null = base price × factor' }),
    purchasePrice: costSchema
      .nullable()
      .optional()
      .openapi({ description: 'Usual cost of one package from suppliers' }),
    canSell: z.boolean().optional(),
    canPurchase: z.boolean().optional(),
    isDefaultPurchase: z.boolean().optional(),
  })
  .openapi('ProductPackagingInput');

export type PackagingInput = z.infer<typeof packagingInputSchema>;

const packagingsSchema = z
  .array(packagingInputSchema)
  .max(10)
  .superRefine((list, ctx) => {
    const names = new Set<string>();
    const barcodes = new Set<string>();
    list.forEach((p, i) => {
      const name = p.name.toLowerCase();
      if (names.has(name)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'name'],
          message: 'Each packaging needs a different name',
        });
      }
      names.add(name);
      if (p.barcode) {
        if (barcodes.has(p.barcode)) {
          ctx.addIssue({ code: 'custom', path: [i, 'barcode'], message: 'Barcode used twice' });
        }
        barcodes.add(p.barcode);
      }
    });
    if (list.filter((p) => p.isDefaultPurchase).length > 1) {
      ctx.addIssue({ code: 'custom', message: 'Only one packaging can be the purchase default' });
    }
  })
  .openapi({ description: 'Replaces the whole list: omitted packagings are removed' });
const productFields = {
  name: trimmedString(200),
  sku: skuSchema.optional().openapi({ description: 'Generated (SKU-000001) when omitted' }),
  barcode: barcodeSchema.nullable().optional(),
  generateBarcode: z.boolean().optional().openapi({
    description: 'Assign an internal EAN-13 (prefix 200) when the product has no barcode',
  }),
  description: optionalNullableString(5000),
  categoryId: uuidSchema,
  brandId: uuidSchema.nullable().optional(),
  unitId: uuidSchema,
  taxCategoryId: uuidSchema
    .nullable()
    .optional()
    .openapi({ description: 'Omit to use the default tax category; null for no tax' }),
  purchasePrice: costSchema.optional().openapi({ description: 'Current purchase cost' }),
  sellingPrice: moneySchema,
  wholesalePrice: moneySchema.nullable().optional(),
  wholesaleMinQty: quantitySchema.nullable().optional(),
  minStockLevel: quantitySchema.optional().openapi({ description: 'Low-stock alert threshold' }),
  reorderQuantity: quantitySchema.nullable().optional(),
  imageUrl: imageUrlSchema,
  trackExpiry: z.boolean().optional(),
  trackBatches: z.boolean().optional(),
  isActive: z.boolean().optional(),
  packagings: packagingsSchema.optional(),
};

type ProductShape = {
  barcode?: string | null | undefined;
  generateBarcode?: boolean | undefined;
  wholesalePrice?: string | null | undefined;
  wholesaleMinQty?: string | null | undefined;
};

function productRules(value: ProductShape, ctx: z.RefinementCtx) {
  if (value.barcode && value.generateBarcode) {
    ctx.addIssue({
      code: 'custom',
      path: ['generateBarcode'],
      message: 'Provide a barcode or generateBarcode, not both',
    });
  }
  const hasPrice = value.wholesalePrice !== undefined && value.wholesalePrice !== null;
  const hasQty = value.wholesaleMinQty !== undefined && value.wholesaleMinQty !== null;
  if (
    hasPrice !== hasQty &&
    (value.wholesalePrice !== undefined || value.wholesaleMinQty !== undefined)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['wholesaleMinQty'],
      message: 'wholesalePrice and wholesaleMinQty must be provided together',
    });
  }
}

export const createProductSchema = z
  .object(productFields)
  .superRefine(productRules)
  .openapi('CreateProductRequest');

export const updateProductSchema = z
  .object(productFields)
  .partial()
  .superRefine(productRules)
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update')
  .openapi('UpdateProductRequest');

export const listProductsQuerySchema = buildListQuerySchema(
  ['name', 'sku', 'sellingPrice', 'createdAt', 'updatedAt'],
  'name',
).extend({
  categoryId: uuidSchema.optional(),
  includeSubcategories: booleanQuery.default(true),
  brandId: uuidSchema.optional(),
  unitId: uuidSchema.optional(),
  taxCategoryId: uuidSchema.optional(),
  isActive: booleanQuery.optional(),
  trackExpiry: booleanQuery.optional(),
  minPrice: moneySchema.optional(),
  maxPrice: moneySchema.optional(),
});

export const lookupQuerySchema = z.object({
  code: z.string().trim().min(1).max(64).openapi({ description: 'Scanned barcode or SKU' }),
  branchId: uuidSchema.optional(),
  quantity: quantitySchema.optional(),
});

export const priceQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  quantity: quantitySchema.default('1'),
  member: booleanQuery.default(false).openapi({ description: 'Customer is a loyalty member' }),
  at: dateInput.optional(),
});

const priceFields = {
  priceType: z.enum(PRICE_TYPES),
  price: moneySchema,
  minQuantity: quantitySchema
    .optional()
    .openapi({ description: 'Quantity from which this price applies (default 1)' }),
  branchId: uuidSchema
    .nullable()
    .optional()
    .openapi({ description: 'Limit to one branch; null = all branches' }),
  startsAt: dateInput.nullable().optional(),
  endsAt: dateInput.nullable().optional(),
  isActive: z.boolean().optional(),
};

function priceWindow(
  value: { startsAt?: Date | null | undefined; endsAt?: Date | null | undefined },
  ctx: z.RefinementCtx,
) {
  if (value.startsAt && value.endsAt && value.endsAt <= value.startsAt) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'endsAt must be after startsAt' });
  }
}

export const createPriceSchema = z
  .object(priceFields)
  .superRefine(priceWindow)
  .openapi('CreateProductPriceRequest');
export const updatePriceSchema = z
  .object(priceFields)
  .partial()
  .superRefine(priceWindow)
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update')
  .openapi('UpdateProductPriceRequest');

export const priceParamsSchema = z.object({ id: uuidSchema, priceId: uuidSchema });

export const importQuerySchema = z.object({
  mode: z.enum(['create', 'upsert']).default('create').openapi({
    description: 'create: fail on existing SKUs; upsert: update products whose SKU exists',
  }),
  dryRun: booleanQuery.default(false).openapi({ description: 'Validate only; nothing is saved' }),
  createMissing: booleanQuery
    .default(false)
    .openapi({ description: 'Create categories and brands that do not exist yet' }),
});

export const exportQuerySchema = listProductsQuerySchema
  .omit({ page: true, limit: true })
  .extend({ format: z.enum(['csv', 'json']).default('csv') });

// --- Responses ----------------------------------------------------------------
export const productPriceResponseSchema = z
  .object({
    id: z.uuid(),
    priceType: z.enum(PRICE_TYPES),
    price: z.string(),
    minQuantity: z.string(),
    branchId: z.uuid().nullable(),
    startsAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
    isActive: z.boolean(),
  })
  .openapi('ProductPrice');

export const productResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    sku: z.string(),
    barcode: z.string().nullable(),
    description: z.string().nullable(),
    category: z.object({ id: z.uuid(), name: z.string() }),
    brand: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    unit: z.object({
      id: z.uuid(),
      name: z.string(),
      abbreviation: z.string(),
      allowDecimal: z.boolean(),
    }),
    taxCategory: z
      .object({ id: z.uuid(), name: z.string(), code: z.string(), rate: z.string() })
      .nullable(),
    purchasePrice: z
      .string()
      .nullable()
      .openapi({ description: 'null when you cannot view cost data' }),
    sellingPrice: z.string(),
    wholesalePrice: z.string().nullable(),
    wholesaleMinQty: z.string().nullable(),
    minStockLevel: z.string(),
    reorderQuantity: z.string().nullable(),
    imageUrl: z.string().nullable(),
    trackExpiry: z.boolean(),
    trackBatches: z.boolean(),
    isActive: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    prices: z.array(productPriceResponseSchema).optional(),
    packagings: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        factor: z.string(),
        barcode: z.string().nullable(),
        sellingPrice: z.string().nullable(),
        effectiveSellingPrice: z
          .string()
          .openapi({ description: 'Price of one package at the till' }),
        purchasePrice: z.string().nullable(),
        canSell: z.boolean(),
        canPurchase: z.boolean(),
        isDefaultPurchase: z.boolean(),
      }),
    ),
  })
  .openapi('Product');

export const resolvedPriceResponseSchema = z
  .object({
    productId: z.uuid(),
    quantity: z.string(),
    unitPrice: z.string(),
    priceType: z.enum(PRICE_TYPES),
    source: z.enum(['BASE', 'WHOLESALE', 'PRICE_LIST']),
    priceListId: z.uuid().nullable(),
    lineSubtotal: z.string(),
  })
  .openapi('ResolvedPrice');

export const importResultSchema = z
  .object({
    dryRun: z.boolean(),
    totalRows: z.number().int(),
    created: z.number().int(),
    updated: z.number().int(),
    categoriesCreated: z.array(z.string()),
    brandsCreated: z.array(z.string()),
  })
  .openapi('ProductImportResult');

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
export type ExportQuery = z.infer<typeof exportQuerySchema>;
export type ImportQuery = z.infer<typeof importQuerySchema>;
export type CreatePriceInput = z.infer<typeof createPriceSchema>;
export type UpdatePriceInput = z.infer<typeof updatePriceSchema>;
export type PriceQuery = z.infer<typeof priceQuerySchema>;
