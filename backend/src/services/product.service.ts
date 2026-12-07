import { fuzzyWhere } from '../utils/fuzzySearch.js';
import type { Db } from '../config/database.js';
import { PERMISSIONS } from '../constants/permissions.js';
import type { Prisma } from '../generated/prisma/client.js';
import { documentSequenceRepository } from '../repositories/documentSequence.repository.js';
import { inventoryRepository } from '../repositories/inventory.repository.js';
import {
  packagingRepository,
  productReferenceRepository as refs,
  productRepository,
  type PriceRecord,
  type ProductRecord,
} from '../repositories/product.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import type { PaginationMeta } from '../utils/apiResponse.js';
import { buildInternalEan13 } from '../utils/barcode.js';
import { assertBranchAccess } from '../utils/branchAccess.js';
import {
  formatCost,
  formatMoney,
  formatNullableMoney,
  formatNullableQuantity,
  formatQuantity,
  roundMoney,
  toDecimal,
} from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreatePriceInput,
  CreateProductInput,
  ListProductsQuery,
  PackagingInput,
  PriceQuery,
  UpdatePriceInput,
  UpdateProductInput,
} from '../validators/product.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { categoryService } from './category.service.js';
import { resolvePackagePrice, resolveUnitPrice } from './pricing.service.js';

// --- DTOs ---------------------------------------------------------------------

export interface ProductPriceDto {
  id: string;
  priceType: PriceRecord['priceType'];
  price: string;
  minQuantity: string;
  branchId: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  isActive: boolean;
}

export const toPriceDto = (p: PriceRecord): ProductPriceDto => ({
  id: p.id,
  priceType: p.priceType,
  price: formatMoney(p.price),
  minQuantity: formatQuantity(p.minQuantity),
  branchId: p.branchId,
  startsAt: p.startsAt,
  endsAt: p.endsAt,
  isActive: p.isActive,
});

/** Cost (purchase price) is commercially sensitive: only shown to users who manage or report on it. */
export function canSeeCost(user: AuthUser | undefined): boolean {
  if (!user) return false;
  return (
    user.isAdmin ||
    [
      PERMISSIONS.REPORTS_FINANCIAL,
      PERMISSIONS.PRODUCTS_CREATE,
      PERMISSIONS.PRODUCTS_UPDATE,
      PERMISSIONS.PURCHASES_CREATE,
    ].some((p) => user.permissions.has(p))
  );
}

export function toProductDto(
  p: ProductRecord,
  options: { showCost: boolean; prices?: PriceRecord[] },
) {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    description: p.description,
    category: { id: p.category.id, name: p.category.name },
    brand: p.brand,
    unit: p.unit,
    taxCategory: p.taxCategory
      ? { ...p.taxCategory, rate: formatQuantity(p.taxCategory.rate) }
      : null,
    purchasePrice: options.showCost ? formatCost(p.purchasePrice) : null,
    sellingPrice: formatMoney(p.sellingPrice),
    wholesalePrice: formatNullableMoney(p.wholesalePrice),
    wholesaleMinQty: formatNullableQuantity(p.wholesaleMinQty),
    minStockLevel: formatQuantity(p.minStockLevel),
    reorderQuantity: formatNullableQuantity(p.reorderQuantity),
    imageUrl: p.imageUrl,
    trackExpiry: p.trackExpiry,
    trackBatches: p.trackBatches,
    isActive: p.isActive,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    packagings: p.packagings.map((pk) => ({
      id: pk.id,
      name: pk.name,
      factor: formatQuantity(pk.factor),
      barcode: pk.barcode,
      sellingPrice: formatNullableMoney(pk.sellingPrice),
      effectiveSellingPrice: formatMoney(
        pk.sellingPrice ?? roundMoney(p.sellingPrice.times(pk.factor)),
      ),
      purchasePrice: options.showCost && pk.purchasePrice ? formatCost(pk.purchasePrice) : null,
      canSell: pk.canSell,
      canPurchase: pk.canPurchase,
      isDefaultPurchase: pk.isDefaultPurchase,
    })),
    ...(options.prices ? { prices: options.prices.map(toPriceDto) } : {}),
  };
}

export type ProductDto = ReturnType<typeof toProductDto>;

// --- Helpers ------------------------------------------------------------------

/** Rejects a barcode already used by another product or packaging (scans must be unambiguous). */
async function assertBarcodeFree(
  barcode: string,
  db: Db,
  own: { productId?: string | undefined; packagingId?: string | undefined },
): Promise<void> {
  const { product, packaging } = await packagingRepository.barcodeOwner(barcode, db);
  if (product && product.id !== own.productId) {
    throw new AppError(
      409,
      'BARCODE_IN_USE',
      `Barcode ${barcode} already belongs to ${product.name}`,
    );
  }
  if (packaging && packaging.id !== own.packagingId) {
    throw new AppError(
      409,
      'BARCODE_IN_USE',
      `Barcode ${barcode} already belongs to ${packaging.product.name} (${packaging.name})`,
    );
  }
}

/**
 * Replaces a product's packagings with `inputs`: updates those with an id,
 * adds new ones and removes the rest. Past purchase and sale lines keep their
 * own copy of the packaging name and factor, so removing one is safe.
 */
async function syncPackagings(
  db: Db,
  productId: string,
  productBarcode: string | null,
  inputs: PackagingInput[],
): Promise<void> {
  const existing = await packagingRepository.listForProduct(productId, db);
  const existingIds = new Set(existing.map((p) => p.id));
  for (const input of inputs) {
    if (input.id && !existingIds.has(input.id)) {
      throw AppError.unprocessable(
        'INVALID_PACKAGING',
        'Packaging does not belong to this product',
      );
    }
    if (input.barcode) {
      if (input.barcode === productBarcode) {
        throw AppError.unprocessable(
          'BARCODE_IN_USE',
          'A package needs its own barcode, different from the single item',
        );
      }
      await assertBarcodeFree(input.barcode, db, { packagingId: input.id });
    }
  }
  const keep = new Set(inputs.flatMap((p) => (p.id ? [p.id] : [])));
  const removed = existing.filter((p) => !keep.has(p.id)).map((p) => p.id);
  if (removed.length) await packagingRepository.deleteMany(removed, db);
  for (const [sortOrder, input] of inputs.entries()) {
    const data = {
      name: input.name,
      factor: input.factor,
      barcode: input.barcode ?? null,
      sellingPrice: input.sellingPrice ?? null,
      purchasePrice: input.purchasePrice ?? null,
      canSell: input.canSell ?? true,
      canPurchase: input.canPurchase ?? true,
      isDefaultPurchase: input.isDefaultPurchase ?? false,
      sortOrder,
    };
    if (input.id) await packagingRepository.update(input.id, data, db);
    else await packagingRepository.create({ ...data, productId }, db);
  }
}

/** Generates the next free SKU (SKU-000001...). */
export async function generateSku(db: Db): Promise<string> {
  for (;;) {
    const sku = await documentSequenceRepository.next(db, {
      scope: 'PRODUCT_SKU',
      prefix: 'SKU-',
      padding: 6,
    });
    if (!(await productRepository.skuExists(sku, db))) return sku;
  }
}

/** Generates the next free internal EAN-13 barcode (prefix 200). */
export async function generateBarcode(db: Db): Promise<string> {
  for (;;) {
    const seq = await documentSequenceRepository.next(db, {
      scope: 'PRODUCT_BARCODE',
      prefix: '',
      padding: 9,
    });
    const barcode = buildInternalEan13(Number(seq));
    if (!(await productRepository.barcodeExists(barcode, db))) return barcode;
  }
}

function assertWholeQuantity(
  allowDecimal: boolean,
  value: string | null | undefined,
  field: string,
) {
  if (!allowDecimal && value && !toDecimal(value).isInteger()) {
    throw AppError.validation('Validation failed', [
      {
        location: 'body',
        path: field,
        message: 'This unit only allows whole quantities',
        code: 'custom',
      },
    ]);
  }
}

interface ReferenceInput {
  categoryId?: string | undefined;
  brandId?: string | null | undefined;
  unitId?: string | undefined;
  taxCategoryId?: string | null | undefined;
}

/** Validates referenced records exist and are active. Returns the unit (for quantity rules). */
async function assertReferences(input: ReferenceInput) {
  const invalid = (code: string, message: string) => AppError.unprocessable(code, message);
  if (input.categoryId) {
    const category = await refs.category(input.categoryId);
    if (!category?.isActive)
      throw invalid('INVALID_CATEGORY', 'Category does not exist or is inactive');
  }
  if (input.brandId) {
    const brand = await refs.brand(input.brandId);
    if (!brand?.isActive) throw invalid('INVALID_BRAND', 'Brand does not exist or is inactive');
  }
  if (input.taxCategoryId) {
    const tax = await refs.taxCategory(input.taxCategoryId);
    if (!tax?.isActive)
      throw invalid('INVALID_TAX_CATEGORY', 'Tax category does not exist or is inactive');
  }
  if (input.unitId) {
    const unit = await refs.unit(input.unitId);
    if (!unit?.isActive) throw invalid('INVALID_UNIT', 'Unit does not exist or is inactive');
    return unit;
  }
  return null;
}

function productSnapshot(p: ProductRecord): Prisma.InputJsonValue {
  return {
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    categoryId: p.categoryId,
    brandId: p.brandId,
    unitId: p.unitId,
    taxCategoryId: p.taxCategoryId,
    purchasePrice: p.purchasePrice.toString(),
    sellingPrice: p.sellingPrice.toString(),
    wholesalePrice: p.wholesalePrice?.toString() ?? null,
    trackExpiry: p.trackExpiry,
    trackBatches: p.trackBatches,
    isActive: p.isActive,
    packagings: p.packagings.map((pk) => `${pk.name} = ${pk.factor.toString()}`),
  };
}

async function loadProduct(id: string): Promise<ProductRecord> {
  const product = await productRepository.findById(id);
  if (!product) throw AppError.notFound('Product');
  return product;
}

/** Builds the Prisma filter shared by list and export. */
export async function buildProductWhere(
  query: Omit<ListProductsQuery, 'page' | 'limit'>,
): Promise<Prisma.ProductWhereInput> {
  const and: Prisma.ProductWhereInput[] = [];
  if (query.search) {
    const term = query.search;
    and.push({
      OR: [
        { name: { contains: term, mode: 'insensitive' } },
        ...(await fuzzyWhere('products', term)),
        { sku: { startsWith: term.toUpperCase() } },
        { barcode: { startsWith: term } },
      ],
    });
  }
  if (query.categoryId) {
    and.push({
      categoryId: query.includeSubcategories
        ? { in: await categoryService.descendantIds(query.categoryId) }
        : query.categoryId,
    });
  }
  if (query.brandId) and.push({ brandId: query.brandId });
  if (query.unitId) and.push({ unitId: query.unitId });
  if (query.taxCategoryId) and.push({ taxCategoryId: query.taxCategoryId });
  if (query.isActive !== undefined) and.push({ isActive: query.isActive });
  if (query.trackExpiry !== undefined) and.push({ trackExpiry: query.trackExpiry });
  if (query.minPrice) and.push({ sellingPrice: { gte: query.minPrice } });
  if (query.maxPrice) and.push({ sellingPrice: { lte: query.maxPrice } });
  return and.length ? { AND: and } : {};
}

// --- Service ------------------------------------------------------------------

export const productService = {
  async list(
    query: ListProductsQuery,
    actor: AuthUser,
  ): Promise<{ items: ProductDto[]; pagination: PaginationMeta }> {
    const { items, total } = await productRepository.list({
      where: await buildProductWhere(query),
      orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
      ...toSkipTake(query),
    });
    const showCost = canSeeCost(actor);
    return {
      items: items.map((p) => toProductDto(p, { showCost })),
      pagination: buildPaginationMeta(query, total),
    };
  },

  async getById(id: string, actor: AuthUser): Promise<ProductDto> {
    const product = await loadProduct(id);
    const prices = await productRepository.findPrices(id);
    return toProductDto(product, { showCost: canSeeCost(actor), prices });
  },

  /**
   * Scanner lookup by exact barcode or SKU, with the resolved price. Only active
   * products. A sellable package barcode (crate, carton…) returns its product plus
   * `packaging` with the price of one package; `quantity` then counts packages.
   */
  async lookup(
    query: { code: string; branchId?: string | undefined; quantity?: string | undefined },
    actor: AuthUser,
  ) {
    if (query.branchId) assertBranchAccess(actor, query.branchId);
    let product = await productRepository.findByCode(query.code);
    let packaging: ProductRecord['packagings'][number] | null = null;
    if (!product) {
      const hit = await productRepository.findByPackagingBarcode(query.code);
      packaging =
        hit?.product.packagings.find((p) => p.id === hit.packagingId && p.canSell) ?? null;
      if (packaging) product = hit!.product;
    }
    if (!product || !product.isActive) throw AppError.notFound('Product');
    const prices = await productRepository.findPrices(product.id);
    const packages = query.quantity ?? '1';
    const quantity = packaging
      ? formatQuantity(toDecimal(packages).times(packaging.factor))
      : packages;
    const price = resolveUnitPrice(product, prices, { quantity, branchId: query.branchId ?? null });
    const packagePrice = packaging
      ? resolvePackagePrice(product, packaging, prices, {
          quantity: packages,
          branchId: query.branchId ?? null,
        })
      : null;
    // Stock on hand for the cashier's branch (informational; the sale re-checks under lock).
    let stock: { quantity: string; available: boolean } | null = null;
    if (query.branchId) {
      const inventory = await inventoryRepository.findOne(query.branchId, product.id);
      const onHand = inventory?.quantity ?? toDecimal(0);
      stock = {
        quantity: formatQuantity(onHand),
        available: onHand.greaterThanOrEqualTo(quantity),
      };
    }
    return {
      product: toProductDto(product, { showCost: canSeeCost(actor) }),
      price: {
        quantity: formatQuantity(quantity),
        unitPrice: formatMoney(price.unitPrice),
        priceType: price.priceType,
        source: price.source,
        priceListId: price.priceListId,
      },
      packaging:
        packaging && packagePrice
          ? {
              id: packaging.id,
              name: packaging.name,
              factor: formatQuantity(packaging.factor),
              barcode: packaging.barcode,
              quantity: formatQuantity(packages),
              price: formatMoney(packagePrice.packagePrice),
              priceType: packagePrice.priceType,
            }
          : null,
      stock,
    };
  },

  async resolvePrice(id: string, query: PriceQuery, actor: AuthUser) {
    if (query.branchId) assertBranchAccess(actor, query.branchId);
    const product = await loadProduct(id);
    const prices = await productRepository.findPrices(id);
    const price = resolveUnitPrice(product, prices, {
      quantity: query.quantity,
      branchId: query.branchId ?? null,
      isMember: query.member,
      ...(query.at ? { at: query.at } : {}),
    });
    return {
      productId: id,
      quantity: formatQuantity(query.quantity),
      unitPrice: formatMoney(price.unitPrice),
      priceType: price.priceType,
      source: price.source,
      priceListId: price.priceListId,
      lineSubtotal: formatMoney(roundMoney(price.unitPrice.times(query.quantity))),
    };
  },

  async create(
    input: CreateProductInput,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<ProductDto> {
    const unit = await assertReferences(input);
    if (unit) {
      assertWholeQuantity(unit.allowDecimal, input.minStockLevel, 'minStockLevel');
      assertWholeQuantity(unit.allowDecimal, input.reorderQuantity, 'reorderQuantity');
      assertWholeQuantity(unit.allowDecimal, input.wholesaleMinQty, 'wholesaleMinQty');
    }
    const taxCategoryId =
      input.taxCategoryId === undefined
        ? ((await refs.defaultTaxCategory())?.id ?? null)
        : input.taxCategoryId;
    // Expiry dates are stored per batch, so expiry tracking implies batch tracking.
    const trackExpiry = input.trackExpiry ?? false;
    const trackBatches = trackExpiry || (input.trackBatches ?? false);
    input.packagings?.forEach((p, i) =>
      assertWholeQuantity(unit?.allowDecimal ?? true, p.factor, `packagings.${i}.factor`),
    );

    return withTransaction(async (tx) => {
      if (input.barcode) await assertBarcodeFree(input.barcode, tx, {});
      const created = await productRepository.create(
        {
          name: input.name,
          sku: input.sku ?? (await generateSku(tx)),
          barcode: input.barcode ?? (input.generateBarcode ? await generateBarcode(tx) : null),
          description: input.description ?? null,
          categoryId: input.categoryId,
          brandId: input.brandId ?? null,
          unitId: input.unitId,
          taxCategoryId,
          purchasePrice: input.purchasePrice ?? '0',
          sellingPrice: input.sellingPrice,
          wholesalePrice: input.wholesalePrice ?? null,
          wholesaleMinQty: input.wholesaleMinQty ?? null,
          minStockLevel: input.minStockLevel ?? '0',
          reorderQuantity: input.reorderQuantity ?? null,
          imageUrl: input.imageUrl ?? null,
          trackExpiry,
          trackBatches,
          isActive: input.isActive ?? true,
          createdById: actor.id,
        },
        tx,
      );
      let product = created;
      if (input.packagings?.length) {
        await syncPackagings(tx, created.id, created.barcode, input.packagings);
        product = (await productRepository.findById(created.id, tx)) ?? created;
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PRODUCT_CREATED,
        entityType: 'Product',
        entityId: product.id,
        newValues: productSnapshot(product),
      });
      return toProductDto(product, { showCost: canSeeCost(actor), prices: [] });
    });
  },

  async update(
    id: string,
    input: UpdateProductInput,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<ProductDto> {
    const before = await loadProduct(id);
    const unit = (await assertReferences(input)) ?? (await refs.unit(before.unitId));
    const allowDecimal = unit?.allowDecimal ?? true;
    assertWholeQuantity(allowDecimal, input.minStockLevel, 'minStockLevel');
    assertWholeQuantity(allowDecimal, input.reorderQuantity, 'reorderQuantity');
    assertWholeQuantity(allowDecimal, input.wholesaleMinQty, 'wholesaleMinQty');
    input.packagings?.forEach((p, i) =>
      assertWholeQuantity(allowDecimal, p.factor, `packagings.${i}.factor`),
    );

    const trackExpiry = input.trackExpiry ?? before.trackExpiry;
    const trackBatches = trackExpiry || (input.trackBatches ?? before.trackBatches);
    const changesStockSemantics =
      trackBatches !== before.trackBatches ||
      (input.unitId !== undefined && input.unitId !== before.unitId);
    if (changesStockSemantics) {
      const stock = await productRepository.totalStock(id);
      if (stock && !stock.isZero()) {
        throw AppError.unprocessable(
          'STOCK_EXISTS',
          'Unit and batch tracking cannot change while the product has stock on hand',
        );
      }
    }

    return withTransaction(async (tx) => {
      const data: Prisma.ProductUncheckedUpdateInput = {};
      const copy = [
        'name',
        'sku',
        'description',
        'categoryId',
        'brandId',
        'unitId',
        'taxCategoryId',
        'purchasePrice',
        'sellingPrice',
        'wholesalePrice',
        'wholesaleMinQty',
        'minStockLevel',
        'reorderQuantity',
        'imageUrl',
        'isActive',
      ] as const;
      for (const key of copy) {
        if (input[key] !== undefined) (data as Record<string, unknown>)[key] = input[key];
      }
      if (input.barcode !== undefined) data.barcode = input.barcode;
      else if (input.generateBarcode && !before.barcode) data.barcode = await generateBarcode(tx);
      data.trackExpiry = trackExpiry;
      data.trackBatches = trackBatches;

      if (input.barcode) await assertBarcodeFree(input.barcode, tx, { productId: id });
      let after = await productRepository.update(id, data, tx);
      if (input.packagings !== undefined) {
        await syncPackagings(tx, id, after.barcode, input.packagings);
        after = (await productRepository.findById(id, tx)) ?? after;
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PRODUCT_UPDATED,
        entityType: 'Product',
        entityId: id,
        oldValues: productSnapshot(before),
        newValues: productSnapshot(after),
      });
      const priceChanged =
        !before.sellingPrice.equals(after.sellingPrice) ||
        !before.purchasePrice.equals(after.purchasePrice);
      if (priceChanged) {
        await auditService.record(tx, ctx, {
          action: AUDIT_ACTIONS.PRODUCT_PRICE_CHANGED,
          entityType: 'Product',
          entityId: id,
          oldValues: {
            sellingPrice: before.sellingPrice.toString(),
            purchasePrice: before.purchasePrice.toString(),
          },
          newValues: {
            sellingPrice: after.sellingPrice.toString(),
            purchasePrice: after.purchasePrice.toString(),
          },
        });
      }
      return toProductDto(after, {
        showCost: canSeeCost(actor),
        prices: await productRepository.findPrices(id, tx),
      });
    });
  },

  /**
   * Products with any stock/sales/purchase history are soft-deleted (kept for
   * reporting, hidden everywhere else); unused products are removed entirely.
   */
  async delete(id: string, ctx: RequestContext): Promise<{ mode: 'soft' | 'hard' }> {
    const product = await loadProduct(id);
    const hasHistory = await productRepository.hasHistory(id);
    if (hasHistory) {
      const stock = await productRepository.totalStock(id);
      if (stock && !stock.isZero()) {
        throw AppError.unprocessable(
          'STOCK_EXISTS',
          'Product still has stock on hand; adjust it to zero first',
        );
      }
    }
    await withTransaction(async (tx) => {
      if (hasHistory)
        await productRepository.update(id, { deletedAt: new Date(), isActive: false }, tx);
      else await productRepository.hardDelete(id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PRODUCT_DELETED,
        entityType: 'Product',
        entityId: id,
        oldValues: productSnapshot(product),
        metadata: { mode: hasHistory ? 'soft' : 'hard' },
      });
    });
    return { mode: hasHistory ? 'soft' : 'hard' };
  },

  async restore(id: string, actor: AuthUser, ctx: RequestContext): Promise<ProductDto> {
    const product = await productRepository.findByIdIncludingDeleted(id);
    if (!product) throw AppError.notFound('Product');
    if (!product.deletedAt) return toProductDto(product, { showCost: canSeeCost(actor) });
    return withTransaction(async (tx) => {
      const restored = await productRepository.update(id, { deletedAt: null, isActive: true }, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PRODUCT_UPDATED,
        entityType: 'Product',
        entityId: id,
        metadata: { restored: true },
      });
      return toProductDto(restored, { showCost: canSeeCost(actor) });
    });
  },

  // --- Price lists ------------------------------------------------------------

  async listPrices(productId: string): Promise<ProductPriceDto[]> {
    await loadProduct(productId);
    return (await productRepository.findPrices(productId)).map(toPriceDto);
  },

  async createPrice(
    productId: string,
    input: CreatePriceInput,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    await loadProduct(productId);
    if (input.branchId) {
      assertBranchAccess(actor, input.branchId);
      if (!(await refs.branch(input.branchId)))
        throw AppError.unprocessable('INVALID_BRANCH', 'Branch does not exist');
    }
    return withTransaction(async (tx) => {
      const price = await productRepository.createPrice(
        {
          productId,
          priceType: input.priceType,
          price: input.price,
          minQuantity: input.minQuantity ?? '1',
          branchId: input.branchId ?? null,
          startsAt: input.startsAt ?? null,
          endsAt: input.endsAt ?? null,
          isActive: input.isActive ?? true,
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PRODUCT_PRICE_CHANGED,
        entityType: 'ProductPrice',
        entityId: price.id,
        branchId: price.branchId,
        newValues: {
          productId,
          priceType: price.priceType,
          price: price.price.toString(),
          minQuantity: price.minQuantity.toString(),
        },
      });
      return toPriceDto(price);
    });
  },

  async updatePrice(
    productId: string,
    priceId: string,
    input: UpdatePriceInput,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    const before = await productRepository.findPrice(productId, priceId);
    if (!before) throw AppError.notFound('Price');
    if (before.branchId) assertBranchAccess(actor, before.branchId);
    if (input.branchId) assertBranchAccess(actor, input.branchId);
    const startsAt = input.startsAt === undefined ? before.startsAt : input.startsAt;
    const endsAt = input.endsAt === undefined ? before.endsAt : input.endsAt;
    if (startsAt && endsAt && endsAt <= startsAt)
      throw AppError.badRequest('endsAt must be after startsAt');

    return withTransaction(async (tx) => {
      const data: Prisma.ProductPriceUncheckedUpdateInput = {};
      for (const key of [
        'priceType',
        'price',
        'minQuantity',
        'branchId',
        'startsAt',
        'endsAt',
        'isActive',
      ] as const) {
        if (input[key] !== undefined) (data as Record<string, unknown>)[key] = input[key];
      }
      const price = await productRepository.updatePrice(priceId, data, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PRODUCT_PRICE_CHANGED,
        entityType: 'ProductPrice',
        entityId: priceId,
        branchId: price.branchId,
        oldValues: { price: before.price.toString(), isActive: before.isActive },
        newValues: { price: price.price.toString(), isActive: price.isActive },
      });
      return toPriceDto(price);
    });
  },

  async deletePrice(
    productId: string,
    priceId: string,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<void> {
    const price = await productRepository.findPrice(productId, priceId);
    if (!price) throw AppError.notFound('Price');
    if (price.branchId) assertBranchAccess(actor, price.branchId);
    await withTransaction(async (tx) => {
      await productRepository.deletePrice(priceId, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PRODUCT_PRICE_CHANGED,
        entityType: 'ProductPrice',
        entityId: priceId,
        branchId: price.branchId,
        oldValues: { productId, priceType: price.priceType, price: price.price.toString() },
        metadata: { deleted: true },
      });
    });
  },
};
