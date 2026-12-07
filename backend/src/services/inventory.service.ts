import type { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import {
  batchRepository,
  inventoryRepository,
  type BatchRecord,
  type InventoryRow,
  type StockStatus,
} from '../repositories/inventory.repository.js';
import { packagingRepository, productRepository } from '../repositories/product.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, resolveBranchId } from '../utils/branchAccess.js';
import { formatCost, formatMoney, formatQuantity, sum, toDecimal, ZERO } from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { addDays, businessDate, formatDateOnly, toDateOnly } from '../utils/time.js';
import type {
  AlertsQuery,
  ListBatchesQuery,
  ListInventoryQuery,
  UpdateStockSettingsInput,
} from '../validators/inventory.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { categoryService } from './category.service.js';
import { canSeeCost } from './product.service.js';

export function stockStatus(quantity: Prisma.Decimal, minStockLevel: Prisma.Decimal): StockStatus {
  if (quantity.lessThanOrEqualTo(0)) return 'out_of_stock';
  if (quantity.lessThanOrEqualTo(minStockLevel)) return 'low_stock';
  return 'in_stock';
}

type MainPackaging = { name: string; factor: string } | null;

/**
 * The packaging used to show stock in bulk ("10 crates + 4"): the purchase
 * default if set, otherwise the largest one.
 */
async function mainPackagings(productIds: string[]): Promise<Map<string, MainPackaging>> {
  if (productIds.length === 0) return new Map();
  const rows = await packagingRepository.forProducts(productIds);
  const map = new Map<string, MainPackaging>();
  for (const r of rows) {
    if (!map.has(r.productId))
      map.set(r.productId, { name: r.name, factor: formatQuantity(r.factor) });
  }
  return map;
}
function toInventoryItem(row: InventoryRow, showCost: boolean, packaging: MainPackaging = null) {
  const quantity = toDecimal(row.quantity);
  const minStockLevel = toDecimal(row.minStockLevel);
  const averageCost = toDecimal(row.averageCost);
  return {
    product: {
      id: row.productId,
      name: row.name,
      sku: row.sku,
      barcode: row.barcode,
      isActive: row.isActive,
    },
    category: { id: row.categoryId, name: row.categoryName },
    unit: row.unit,
    /** Bulk packaging to show the quantity in (e.g. Crate = 24), if the product has one. */
    packaging,
    quantity: formatQuantity(quantity),
    minStockLevel: formatQuantity(minStockLevel),
    reorderQuantity: row.reorderQuantity === null ? null : formatQuantity(row.reorderQuantity),
    status: stockStatus(quantity, minStockLevel),
    averageCost: showCost ? formatCost(averageCost) : null,
    stockValue: showCost
      ? formatMoney(quantity.greaterThan(0) ? quantity.times(averageCost) : ZERO)
      : null,
    trackBatches: row.trackBatches,
    trackExpiry: row.trackExpiry,
    binLocation: row.binLocation,
    lastMovementAt: row.lastMovementAt,
  };
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000,
  );
}

export function toBatchDto(batch: BatchRecord, showCost: boolean) {
  const expiry = formatDateOnly(batch.expiryDate);
  return {
    id: batch.id,
    batchNumber: batch.batchNumber,
    lotNumber: batch.lotNumber,
    manufactureDate: formatDateOnly(batch.manufactureDate),
    expiryDate: expiry,
    daysToExpiry: expiry ? daysBetween(businessDate(), expiry) : null,
    quantityReceived: formatQuantity(batch.quantityReceived),
    quantityRemaining: formatQuantity(batch.quantityRemaining),
    unitCost: showCost ? formatCost(batch.unitCost) : null,
    receivedAt: batch.receivedAt,
    product: batch.product,
    branch: batch.branch,
  };
}

/** Branches the user can see, or null for all. */
function accessibleBranchIds(actor: AuthUser, branchId?: string): string[] | null {
  if (branchId) {
    assertBranchAccess(actor, branchId);
    return [branchId];
  }
  return actor.hasAllBranchAccess ? null : [...actor.branchIds];
}

export const inventoryService = {
  async list(query: ListInventoryQuery, actor: AuthUser) {
    const branchId = resolveBranchId(actor, query.branchId);
    const categoryIds = query.categoryId
      ? await categoryService.descendantIds(query.categoryId)
      : undefined;
    const { items, total } = await inventoryRepository.list(
      {
        branchId,
        search: query.search,
        categoryIds,
        status: query.status,
        includeInactive: query.includeInactive,
      },
      { ...toSkipTake(query), sortBy: query.sortBy, sortOrder: query.sortOrder },
    );
    const showCost = canSeeCost(actor);
    const packagings = await mainPackagings(items.map((row) => row.productId));
    return {
      branchId,
      items: items.map((row) =>
        toInventoryItem(row, showCost, packagings.get(row.productId) ?? null),
      ),
      pagination: buildPaginationMeta(query, total),
    };
  },

  /** Stock of one product in every accessible branch, plus batches for one branch. */
  async productStock(productId: string, branchId: string | undefined, actor: AuthUser) {
    const product = await productRepository.findById(productId);
    if (!product) throw AppError.notFound('Product');
    const showCost = canSeeCost(actor);
    const branchIds = accessibleBranchIds(actor, branchId);
    const rows = await inventoryRepository.productStockByBranch(productId, branchIds);
    const branches = rows.map((r) => {
      const min = r.minStockLevel ?? product.minStockLevel;
      return {
        branch: r.branch,
        quantity: formatQuantity(r.quantity),
        minStockLevel: formatQuantity(min),
        status: stockStatus(r.quantity, min),
        averageCost: showCost ? formatCost(r.averageCost) : null,
        stockValue: showCost
          ? formatMoney(r.quantity.greaterThan(0) ? r.quantity.times(r.averageCost) : ZERO)
          : null,
        binLocation: r.binLocation,
        lastMovementAt: r.lastMovementAt,
      };
    });
    const batches = product.trackBatches
      ? (
          await batchRepository.list({
            where: {
              productId,
              quantityRemaining: { gt: 0 },
              ...(branchIds ? { branchId: { in: branchIds } } : {}),
            },
            skip: 0,
            take: 500,
          })
        ).items.map((b) => toBatchDto(b, showCost))
      : [];
    return {
      product: {
        id: product.id,
        name: product.name,
        sku: product.sku,
        unit: product.unit.abbreviation,
        trackBatches: product.trackBatches,
        packagings: product.packagings.map((p) => ({
          name: p.name,
          factor: formatQuantity(p.factor),
        })),
      },
      totalQuantity: formatQuantity(sum(rows.map((r) => r.quantity))),
      branches,
      batches,
    };
  },

  /** Low-stock, out-of-stock and expiry alerts for one branch. */
  async alerts(query: AlertsQuery, actor: AuthUser) {
    const branchId = resolveBranchId(actor, query.branchId);
    const page = {
      skip: 0,
      take: query.limit,
      sortBy: 'quantity' as const,
      sortOrder: 'asc' as const,
    };
    const today = businessDate();
    const horizon = addDays(today, query.expiringWithinDays);
    const showCost = canSeeCost(actor);

    const [low, out, counts, expiring, expired] = await Promise.all([
      inventoryRepository.list({ branchId, status: 'low_stock' }, page),
      inventoryRepository.list({ branchId, status: 'out_of_stock' }, page),
      inventoryRepository.statusCounts(branchId),
      batchRepository.list({
        where: {
          branchId,
          quantityRemaining: { gt: 0 },
          expiryDate: { gte: toDateOnly(today), lte: toDateOnly(horizon) },
        },
        skip: 0,
        take: query.limit,
      }),
      batchRepository.list({
        where: { branchId, quantityRemaining: { gt: 0 }, expiryDate: { lt: toDateOnly(today) } },
        skip: 0,
        take: query.limit,
      }),
    ]);

    return {
      branchId,
      generatedAt: new Date(),
      summary: {
        lowStock: counts.lowStock,
        outOfStock: counts.outOfStock,
        expiringSoon: expiring.total,
        expired: expired.total,
        expiringWithinDays: query.expiringWithinDays,
      },
      lowStock: low.items.map((r) => toInventoryItem(r, showCost)),
      outOfStock: out.items.map((r) => toInventoryItem(r, showCost)),
      expiringSoon: expiring.items.map((b) => toBatchDto(b, showCost)),
      expired: expired.items.map((b) => toBatchDto(b, showCost)),
    };
  },

  /**
   * Inventory valuation at weighted-average cost (and at retail price for
   * potential margin). Requires cost visibility.
   */
  async valuation(branchId: string | undefined, actor: AuthUser) {
    const branchIds = accessibleBranchIds(actor, branchId);
    const [byCategory, byBranch] = await Promise.all([
      inventoryRepository.valuationByCategory(branchIds),
      inventoryRepository.valuationByBranch(branchIds),
    ]);
    const totalCost = sum(byBranch.map((b) => b.value ?? ZERO));
    const totalRetail = sum(byBranch.map((b) => b.retailValue ?? ZERO));
    return {
      method: 'WEIGHTED_AVERAGE_COST',
      generatedAt: new Date(),
      totals: {
        costValue: formatMoney(totalCost),
        retailValue: formatMoney(totalRetail),
        potentialGrossMargin: formatMoney(totalRetail.minus(totalCost)),
      },
      byBranch: byBranch.map((b) => ({
        branch: { id: b.branchId, code: b.branchCode, name: b.branchName },
        costValue: formatMoney(b.value ?? ZERO),
        retailValue: formatMoney(b.retailValue ?? ZERO),
      })),
      byCategory: byCategory.map((c) => ({
        category: { id: c.categoryId, name: c.categoryName },
        products: Number(c.products),
        quantity: formatQuantity(c.quantity),
        costValue: formatMoney(c.value),
        retailValue: formatMoney(c.retailValue),
      })),
    };
  },

  async listBatches(query: ListBatchesQuery, actor: AuthUser) {
    const branchIds = accessibleBranchIds(actor, query.branchId);
    const today = toDateOnly(businessDate());
    const where: Prisma.StockBatchWhereInput = {};
    if (branchIds) where.branchId = { in: branchIds };
    if (query.productId) where.productId = query.productId;
    if (!query.includeEmpty) where.quantityRemaining = { gt: 0 };
    if (query.expired === true) where.expiryDate = { lt: today };
    else if (query.expiringWithinDays !== undefined) {
      where.expiryDate = {
        gte: today,
        lte: toDateOnly(addDays(businessDate(), query.expiringWithinDays)),
      };
    } else if (query.expired === false) {
      where.OR = [{ expiryDate: null }, { expiryDate: { gte: today } }];
    }
    const { items, total } = await batchRepository.list({ where, ...toSkipTake(query) });
    const showCost = canSeeCost(actor);
    return {
      items: items.map((b) => toBatchDto(b, showCost)),
      pagination: buildPaginationMeta(query, total),
    };
  },

  /** Branch-level reorder level and shelf location (does not change quantities). */
  async updateSettings(
    productId: string,
    input: UpdateStockSettingsInput,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    const branchId = resolveBranchId(actor, input.branchId);
    const product = await productRepository.findById(productId);
    if (!product) throw AppError.notFound('Product');
    const branch = await branchRepository.findBasic(branchId);
    if (!branch) throw AppError.notFound('Branch');
    if (
      input.minStockLevel &&
      !product.unit.allowDecimal &&
      !toDecimal(input.minStockLevel).isInteger()
    ) {
      throw AppError.unprocessable(
        'WHOLE_QUANTITY_REQUIRED',
        `${product.name} uses whole units only`,
      );
    }
    const data: { minStockLevel?: string | null; binLocation?: string | null } = {};
    if (input.minStockLevel !== undefined) data.minStockLevel = input.minStockLevel;
    if (input.binLocation !== undefined) data.binLocation = input.binLocation;
    const updated = await inventoryRepository.updateSettings(branchId, productId, data);
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.PRODUCT_UPDATED,
      entityType: 'Inventory',
      entityId: productId,
      branchId,
      newValues: {
        minStockLevel: data.minStockLevel ?? null,
        binLocation: data.binLocation ?? null,
      },
    });
    return {
      branchId,
      productId,
      quantity: formatQuantity(updated.quantity),
      minStockLevel:
        updated.minStockLevel === null
          ? formatQuantity(product.minStockLevel)
          : formatQuantity(updated.minStockLevel),
      usesProductDefault: updated.minStockLevel === null,
      binLocation: updated.binLocation,
    };
  },
};
