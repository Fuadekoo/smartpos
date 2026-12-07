import { z } from 'zod';
import type { TxClient } from '../config/database.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  productReferenceRepository,
  productRepository,
} from '../repositories/product.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { CsvParseError, parseCsvWithHeader, toCsv } from '../utils/csv.js';
import {
  formatCost,
  formatMoney,
  formatNullableMoney,
  formatNullableQuantity,
  formatQuantity,
  toDecimal,
} from '../utils/decimal.js';
import { slugify } from '../utils/slug.js';
import { withTransaction } from '../utils/transaction.js';
import { costSchema, moneySchema, quantitySchema } from '../validators/common.validator.js';
import {
  barcodeSchema,
  skuSchema,
  type ExportQuery,
  type ImportQuery,
} from '../validators/product.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { buildProductWhere, canSeeCost, generateSku } from './product.service.js';

export const MAX_IMPORT_ROWS = 5000;
const MAX_REPORTED_ERRORS = 200;

/** Column order shared by import templates and exports (round-trippable). */
export const PRODUCT_COLUMNS = [
  'sku',
  'barcode',
  'name',
  'description',
  'category',
  'brand',
  'unit',
  'taxCode',
  'purchasePrice',
  'sellingPrice',
  'wholesalePrice',
  'wholesaleMinQty',
  'minStockLevel',
  'reorderQuantity',
  'trackExpiry',
  'trackBatches',
  'isActive',
  'imageUrl',
] as const;

const emptyToUndefined = (value: unknown) =>
  value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value;

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(emptyToUndefined, schema.optional());

const csvBoolean = z.preprocess((value) => {
  if (typeof value === 'boolean') return value;
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  if (text === '') return undefined;
  if (['true', 'yes', 'y', '1'].includes(text)) return true;
  if (['false', 'no', 'n', '0'].includes(text)) return false;
  return value;
}, z.boolean().optional());

/** One import row. Values may be CSV strings or JSON scalars. */
const importRowSchema = z.object({
  sku: optional(skuSchema),
  barcode: optional(barcodeSchema),
  name: z.preprocess(emptyToUndefined, z.string().trim().min(1, 'name is required').max(200)),
  description: optional(z.string().max(5000)),
  category: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1, 'category is required').max(250),
  ),
  brand: optional(z.string().trim().max(120)),
  unit: z.preprocess(emptyToUndefined, z.string().trim().min(1, 'unit is required').max(50)),
  taxCode: optional(z.string().trim().max(30)),
  purchasePrice: optional(costSchema),
  sellingPrice: z.preprocess(emptyToUndefined, moneySchema),
  wholesalePrice: optional(moneySchema),
  wholesaleMinQty: optional(quantitySchema),
  minStockLevel: optional(quantitySchema),
  reorderQuantity: optional(quantitySchema),
  trackExpiry: csvBoolean,
  trackBatches: csvBoolean,
  isActive: csvBoolean,
  imageUrl: optional(z.url({ protocol: /^https?$/ }).max(500)),
});

type ImportRow = z.infer<typeof importRowSchema>;

export interface ImportRowError {
  row: number;
  field: string;
  message: string;
}

export interface ImportResult {
  dryRun: boolean;
  totalRows: number;
  created: number;
  updated: number;
  categoriesCreated: string[];
  brandsCreated: string[];
}

interface ResolvedRow {
  rowNumber: number;
  data: ImportRow;
  existingId: string | null;
  categoryPath: string[];
  brandName: string | null;
  unitId: string;
  taxCategoryId: string | null;
}

const key = (value: string) => value.trim().toLowerCase();

/** "Beverages > Soft Drinks" → ["Beverages", "Soft Drinks"] */
function parseCategoryPath(value: string): string[] {
  return value
    .split('>')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Parses the request body (CSV text or { rows: [...] } JSON) into raw rows. */
export function extractRows(body: unknown): Array<Record<string, unknown>> {
  if (typeof body === 'string') {
    try {
      return parseCsvWithHeader(body);
    } catch (error) {
      if (error instanceof CsvParseError) {
        throw AppError.badRequest(`Invalid CSV at line ${error.line}: ${error.message}`);
      }
      throw error;
    }
  }
  if (body && typeof body === 'object' && Array.isArray((body as { rows?: unknown }).rows)) {
    return (body as { rows: Array<Record<string, unknown>> }).rows;
  }
  throw AppError.badRequest(
    'Send CSV (Content-Type: text/csv) or JSON of the form { "rows": [...] }',
  );
}

export const productImportService = {
  async import(
    rawRows: Array<Record<string, unknown>>,
    options: ImportQuery,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<ImportResult> {
    if (rawRows.length === 0) throw AppError.badRequest('The import contains no rows');
    if (rawRows.length > MAX_IMPORT_ROWS) {
      throw AppError.badRequest(`At most ${MAX_IMPORT_ROWS} rows can be imported at once`);
    }

    const errors: ImportRowError[] = [];
    const addError = (row: number, field: string, message: string) => {
      if (errors.length < MAX_REPORTED_ERRORS) errors.push({ row, field, message });
    };

    // 1. Validate each row's shape. Row numbers match a spreadsheet (header = row 1).
    const parsed: Array<{ rowNumber: number; data: ImportRow }> = [];
    rawRows.forEach((raw, index) => {
      const rowNumber = index + 2;
      const result = importRowSchema.safeParse(raw);
      if (!result.success) {
        for (const issue of result.error.issues)
          addError(rowNumber, issue.path.join('.') || 'row', issue.message);
        return;
      }
      const data = result.data;
      if ((data.wholesalePrice === undefined) !== (data.wholesaleMinQty === undefined)) {
        addError(
          rowNumber,
          'wholesaleMinQty',
          'wholesalePrice and wholesaleMinQty must be provided together',
        );
      }
      if (options.mode === 'upsert' && !data.sku)
        addError(rowNumber, 'sku', 'sku is required in upsert mode');
      parsed.push({ rowNumber, data });
    });

    // 2. Duplicates inside the file — checked on every row (even ones with other
    //    errors) so the user sees all problems in one pass.
    const seenSku = new Map<string, number>();
    const seenBarcode = new Map<string, number>();
    rawRows.forEach((raw, index) => {
      const rowNumber = index + 2;
      const sku = skuSchema.safeParse(emptyToUndefined(raw.sku));
      if (sku.success) {
        const first = seenSku.get(sku.data);
        if (first) addError(rowNumber, 'sku', `Duplicate SKU (also on row ${first})`);
        else seenSku.set(sku.data, rowNumber);
      }
      const barcode = typeof raw.barcode === 'string' ? raw.barcode.trim() : raw.barcode;
      if (typeof barcode === 'string' && barcode !== '') {
        const first = seenBarcode.get(barcode);
        if (first) addError(rowNumber, 'barcode', `Duplicate barcode (also on row ${first})`);
        else seenBarcode.set(barcode, rowNumber);
      }
    });

    // 3. Resolve references against the database.
    const [{ units, taxes, brands, categories }, existingBySku, existingByBarcode] =
      await Promise.all([
        productReferenceRepository.importLookups(),
        productRepository.findManyBySkus([...seenSku.keys()]),
        productRepository.findManyByBarcodes([...seenBarcode.keys()]),
      ]);
    const unitByKey = new Map<string, (typeof units)[number]>();
    for (const u of units) {
      unitByKey.set(key(u.abbreviation), u);
      unitByKey.set(key(u.name), u);
    }
    const taxByCode = new Map(taxes.map((t) => [key(t.code), t.id]));
    const defaultTaxId = taxes.find((t) => t.isDefault)?.id ?? null;
    const brandByName = new Map(brands.map((b) => [key(b.name), b.id]));
    const skuOwner = new Map(existingBySku.map((p) => [p.sku, p]));
    const barcodeOwner = new Map(existingByBarcode.map((p) => [p.barcode!, p.sku]));
    const categoryIndex = new Map(
      categories.map((c) => [`${c.parentId ?? 'root'}|${key(c.name)}`, c.id]),
    );

    const resolveCategory = (path: string[]): string | null => {
      let parent: string | null = null;
      for (const name of path) {
        const found: string | undefined = categoryIndex.get(`${parent ?? 'root'}|${key(name)}`);
        if (!found) return null;
        parent = found;
      }
      return parent;
    };

    const missingCategories = new Set<string>();
    const missingBrands = new Set<string>();
    const resolved: ResolvedRow[] = [];

    for (const { rowNumber, data } of parsed) {
      const unit = unitByKey.get(key(data.unit));
      if (!unit) {
        addError(rowNumber, 'unit', `Unknown unit "${data.unit}"`);
        continue;
      }
      for (const field of ['minStockLevel', 'reorderQuantity', 'wholesaleMinQty'] as const) {
        const value = data[field];
        if (!unit.allowDecimal && value && !toDecimal(value).isInteger()) {
          addError(rowNumber, field, `Unit "${unit.abbreviation}" only allows whole quantities`);
        }
      }

      let taxCategoryId: string | null = defaultTaxId;
      if (data.taxCode) {
        if (['none', 'no_tax', '-'].includes(key(data.taxCode))) taxCategoryId = null;
        else {
          taxCategoryId = taxByCode.get(key(data.taxCode)) ?? null;
          if (!taxCategoryId) addError(rowNumber, 'taxCode', `Unknown tax code "${data.taxCode}"`);
        }
      }

      const categoryPath = parseCategoryPath(data.category);
      if (!resolveCategory(categoryPath)) {
        if (options.createMissing) missingCategories.add(categoryPath.join(' > '));
        else
          addError(
            rowNumber,
            'category',
            `Unknown category "${data.category}" (use createMissing=true to create it)`,
          );
      }

      const brandName = data.brand ?? null;
      if (brandName && !brandByName.has(key(brandName))) {
        if (options.createMissing) missingBrands.add(brandName);
        else
          addError(
            rowNumber,
            'brand',
            `Unknown brand "${brandName}" (use createMissing=true to create it)`,
          );
      }

      const existing = data.sku ? skuOwner.get(data.sku) : undefined;
      if (existing?.deletedAt) {
        addError(rowNumber, 'sku', 'SKU belongs to a deleted product; restore it instead');
      } else if (existing && options.mode === 'create') {
        addError(
          rowNumber,
          'sku',
          'A product with this SKU already exists (use mode=upsert to update)',
        );
      }
      if (data.barcode) {
        const owner = barcodeOwner.get(data.barcode);
        if (owner && owner !== data.sku)
          addError(rowNumber, 'barcode', `Barcode already used by SKU ${owner}`);
      }

      resolved.push({
        rowNumber,
        data,
        existingId: existing && !existing.deletedAt ? existing.id : null,
        categoryPath,
        brandName,
        unitId: unit.id,
        taxCategoryId,
      });
    }

    if (errors.length) {
      throw AppError.unprocessable(
        'IMPORT_VALIDATION_FAILED',
        `Import has ${errors.length}${errors.length === MAX_REPORTED_ERRORS ? '+' : ''} error(s); nothing was saved`,
        {
          errors,
        },
      );
    }

    const summary: ImportResult = {
      dryRun: options.dryRun,
      totalRows: resolved.length,
      created: resolved.filter((r) => !r.existingId).length,
      updated: resolved.filter((r) => r.existingId).length,
      categoriesCreated: [...missingCategories],
      brandsCreated: [...missingBrands],
    };
    if (options.dryRun) return summary;

    // 4. Persist everything atomically.
    await withTransaction(
      async (tx) => {
        for (const path of missingCategories)
          await ensureCategoryPath(tx, parseCategoryPath(path), categoryIndex);
        for (const name of missingBrands) {
          const brand = await tx.brand.create({ data: { name }, select: { id: true } });
          brandByName.set(key(name), brand.id);
        }

        for (const row of resolved) {
          const d = row.data;
          const fields = {
            name: d.name,
            description: d.description ?? null,
            categoryId: resolveCategory(row.categoryPath)!,
            brandId: row.brandName ? brandByName.get(key(row.brandName))! : null,
            unitId: row.unitId,
            taxCategoryId: row.taxCategoryId,
            sellingPrice: d.sellingPrice,
            wholesalePrice: d.wholesalePrice ?? null,
            wholesaleMinQty: d.wholesaleMinQty ?? null,
            ...(d.purchasePrice !== undefined ? { purchasePrice: d.purchasePrice } : {}),
            ...(d.minStockLevel !== undefined ? { minStockLevel: d.minStockLevel } : {}),
            ...(d.reorderQuantity !== undefined ? { reorderQuantity: d.reorderQuantity } : {}),
            ...(d.imageUrl !== undefined ? { imageUrl: d.imageUrl } : {}),
            ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
            ...(d.barcode !== undefined ? { barcode: d.barcode } : {}),
          };
          const trackExpiry = d.trackExpiry ?? false;
          const tracking = { trackExpiry, trackBatches: trackExpiry || (d.trackBatches ?? false) };

          if (row.existingId) {
            await tx.product.update({
              where: { id: row.existingId },
              data: {
                ...fields,
                ...(d.trackExpiry !== undefined || d.trackBatches !== undefined ? tracking : {}),
              },
            });
          } else {
            await tx.product.create({
              data: {
                ...fields,
                ...tracking,
                sku: d.sku ?? (await generateSku(tx)),
                createdById: actor.id,
              },
            });
          }
        }

        await auditService.record(tx, ctx, {
          action: AUDIT_ACTIONS.PRODUCTS_IMPORTED,
          entityType: 'Product',
          metadata: {
            mode: options.mode,
            created: summary.created,
            updated: summary.updated,
            categoriesCreated: summary.categoriesCreated,
            brandsCreated: summary.brandsCreated,
          },
        });
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeoutMs: 120_000,
        maxRetries: 0,
      },
    );
    return summary;
  },

  /** Exports products matching the list filters, in the import column layout. */
  async export(
    query: ExportQuery,
    actor: AuthUser,
  ): Promise<{ contentType: string; filename: string; body: string }> {
    const { format, ...filters } = query;
    const { items } = await productRepository.list({
      where: await buildProductWhere(filters),
      orderBy: [{ [filters.sortBy]: filters.sortOrder }, { id: 'asc' }],
    });
    const showCost = canSeeCost(actor);
    const rows = items.map((p) => ({
      sku: p.sku,
      barcode: p.barcode,
      name: p.name,
      description: p.description,
      category: p.category.parent
        ? `${p.category.parent.name} > ${p.category.name}`
        : p.category.name,
      brand: p.brand?.name ?? null,
      unit: p.unit.abbreviation,
      taxCode: p.taxCategory?.code ?? 'NONE',
      purchasePrice: showCost ? formatCost(p.purchasePrice) : null,
      sellingPrice: formatMoney(p.sellingPrice),
      wholesalePrice: formatNullableMoney(p.wholesalePrice),
      wholesaleMinQty: formatNullableQuantity(p.wholesaleMinQty),
      minStockLevel: formatQuantity(p.minStockLevel),
      reorderQuantity: formatNullableQuantity(p.reorderQuantity),
      trackExpiry: p.trackExpiry,
      trackBatches: p.trackBatches,
      isActive: p.isActive,
      imageUrl: p.imageUrl,
    }));
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'json') {
      return {
        contentType: 'application/json',
        filename: `products-${stamp}.json`,
        body: JSON.stringify(rows),
      };
    }
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `products-${stamp}.csv`,
      body: toCsv(PRODUCT_COLUMNS, rows),
    };
  },
};

/** Creates any missing levels of a category path, updating the index in place. */
async function ensureCategoryPath(
  tx: TxClient,
  path: string[],
  index: Map<string, string>,
): Promise<void> {
  let parent: string | null = null;
  for (const name of path) {
    const indexKey = `${parent ?? 'root'}|${key(name)}`;
    let id = index.get(indexKey);
    if (!id) {
      const base = slugify(path.slice(0, path.indexOf(name) + 1).join(' ')) || 'category';
      let slug = base;
      for (let n = 2; (await tx.category.count({ where: { slug } })) > 0; n += 1)
        slug = `${base}-${n}`;
      id = (
        await tx.category.create({ data: { name, slug, parentId: parent }, select: { id: true } })
      ).id;
      index.set(indexKey, id);
    }
    parent = id;
  }
}
