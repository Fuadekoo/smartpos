import {
  Prisma,
  type AdjustmentReason,
  type StockMovementType,
} from '../generated/prisma/client.js';
import type { TxClient } from '../config/database.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { inventoryLockRepository } from '../repositories/inventory.repository.js';
import {
  stockAdjustmentRepository,
  type AdjustmentRecord,
} from '../repositories/stockAdjustment.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope, resolveBranchId } from '../utils/branchAccess.js';
import {
  formatCost,
  formatMoney,
  formatQuantity,
  roundMoney,
  sum,
  toDecimal,
  ZERO,
} from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  ListAdjustmentsQuery,
  StockCountInput,
  StockInInput,
  StockOutInput,
} from '../validators/inventory.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { canSeeCost } from './product.service.js';
import { stockLedger, type MovementRequest, type MovementResult } from './stockLedger.service.js';

/** Stock operations lock rows explicitly, so READ COMMITTED + FOR UPDATE is correct and avoids needless retries. */
const STOCK_TX = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  timeoutMs: 30_000,
};

export function toAdjustmentDto(a: AdjustmentRecord, showCost: boolean) {
  const valueChange = sum(a.items.map((i) => roundMoney(i.quantityChange.times(i.unitCost))));
  return {
    id: a.id,
    adjustmentNumber: a.adjustmentNumber,
    reason: a.reason,
    note: a.note,
    branch: a.branch,
    createdBy: { id: a.createdBy.id, name: `${a.createdBy.firstName} ${a.createdBy.lastName}` },
    createdAt: a.createdAt,
    totalValueChange: showCost ? formatMoney(valueChange) : null,
    items: a.items.map((i) => ({
      product: i.product,
      batch: i.batch,
      quantityBefore: formatQuantity(i.quantityBefore),
      quantityChange: formatQuantity(i.quantityChange),
      quantityAfter: formatQuantity(i.quantityAfter),
      unitCost: showCost ? formatCost(i.unitCost) : null,
    })),
  };
}

/** Item rows (one per batch allocation) with product-level before/after chained from ledger results. */
function itemsFromResults(
  adjustmentId: string,
  results: MovementResult[],
): Prisma.StockAdjustmentItemCreateManyInput[] {
  const items: Prisma.StockAdjustmentItemCreateManyInput[] = [];
  for (const result of results) {
    const sign = result.direction === 'IN' ? 1 : -1;
    let running = result.quantityAfter.minus(result.quantity.times(sign));
    for (const allocation of result.allocations) {
      const change = allocation.quantity.times(sign);
      items.push({
        stockAdjustmentId: adjustmentId,
        productId: result.productId,
        batchId: allocation.batchId,
        quantityBefore: running,
        quantityChange: change,
        quantityAfter: running.plus(change),
        unitCost: allocation.unitCost,
      });
      running = running.plus(change);
    }
  }
  return items;
}

async function prepareBranch(actor: AuthUser, requested: string | undefined) {
  const branchId = resolveBranchId(actor, requested);
  const branch = await branchRepository.findBasic(branchId);
  if (!branch) throw AppError.notFound('Branch');
  if (!branch.isActive) throw AppError.unprocessable('BRANCH_INACTIVE', 'Branch is inactive');
  return branch;
}

async function createAdjustment(
  tx: TxClient,
  branch: { id: string; code: string },
  reason: AdjustmentReason,
  note: string | null | undefined,
  actor: AuthUser,
) {
  const adjustmentNumber = await nextDocumentNumber(tx, 'STOCK_ADJUSTMENT', branch.code);
  const adjustment = await stockAdjustmentRepository.create(
    {
      adjustmentNumber,
      branchId: branch.id,
      reason,
      note: note ?? null,
      createdById: actor.id,
      approvedById: actor.id,
    },
    tx,
  );
  return { id: adjustment.id, adjustmentNumber };
}

async function finish(
  tx: TxClient,
  adjustmentId: string,
  items: Prisma.StockAdjustmentItemCreateManyInput[],
  ctx: RequestContext,
  audit: { branchId: string; reason: string; adjustmentNumber: string },
) {
  if (items.length) await stockAdjustmentRepository.createItems(items, tx);
  await auditService.record(tx, ctx, {
    action: AUDIT_ACTIONS.STOCK_ADJUSTED,
    entityType: 'StockAdjustment',
    entityId: adjustmentId,
    branchId: audit.branchId,
    metadata: {
      adjustmentNumber: audit.adjustmentNumber,
      reason: audit.reason,
      lines: items.length,
    },
  });
  return (await stockAdjustmentRepository.findById(adjustmentId, tx))!;
}

const OUT_TYPES: Record<StockOutInput['reason'], StockMovementType> = {
  DAMAGE: 'DAMAGED',
  EXPIRY: 'EXPIRED',
  THEFT: 'ADJUSTMENT_OUT',
  LOSS: 'ADJUSTMENT_OUT',
  CORRECTION: 'ADJUSTMENT_OUT',
  OTHER: 'ADJUSTMENT_OUT',
};

export const stockAdjustmentService = {
  /** Opening balances and other stock additions (purchases are received via Purchases). */
  async stockIn(input: StockInInput, actor: AuthUser, ctx: RequestContext) {
    const branch = await prepareBranch(actor, input.branchId);
    const isOpening = input.reason === 'OPENING_STOCK';
    const adjustment = await withTransaction(async (tx) => {
      const doc = await createAdjustment(tx, branch, input.reason, input.note, actor);
      const requests: MovementRequest[] = input.items.map((item) => ({
        direction: 'IN',
        branchId: branch.id,
        productId: item.productId,
        quantity: item.quantity,
        unitCost: item.unitCost,
        type: isOpening ? 'OPENING_STOCK' : 'ADJUSTMENT_IN',
        referenceType: isOpening ? 'OPENING' : 'STOCK_ADJUSTMENT',
        referenceId: doc.id,
        referenceNo: doc.adjustmentNumber,
        note: input.note ?? null,
        performedById: actor.id,
        batch: {
          ...(item.batchId ? { batchId: item.batchId } : {}),
          ...(item.batchNumber ? { batchNumber: item.batchNumber } : {}),
          ...(item.lotNumber !== undefined ? { lotNumber: item.lotNumber } : {}),
          ...(item.expiryDate ? { expiryDate: item.expiryDate } : {}),
          ...(item.manufactureDate ? { manufactureDate: item.manufactureDate } : {}),
        },
      }));
      const results = await stockLedger.apply(tx, requests);
      return finish(tx, doc.id, itemsFromResults(doc.id, results), ctx, {
        branchId: branch.id,
        reason: input.reason,
        adjustmentNumber: doc.adjustmentNumber,
      });
    }, STOCK_TX);
    return toAdjustmentDto(adjustment, canSeeCost(actor));
  },

  /** Write-offs: damage, expiry, theft, loss. Expired batches may be written off. */
  async stockOut(input: StockOutInput, actor: AuthUser, ctx: RequestContext) {
    const branch = await prepareBranch(actor, input.branchId);
    const adjustment = await withTransaction(async (tx) => {
      const doc = await createAdjustment(tx, branch, input.reason, input.note, actor);
      const results = await stockLedger.apply(
        tx,
        input.items.map((item) => ({
          direction: 'OUT' as const,
          branchId: branch.id,
          productId: item.productId,
          quantity: item.quantity,
          batchId: item.batchId ?? null,
          allowExpired: true,
          type: OUT_TYPES[input.reason],
          referenceType: 'STOCK_ADJUSTMENT' as const,
          referenceId: doc.id,
          referenceNo: doc.adjustmentNumber,
          note: input.note ?? null,
          performedById: actor.id,
        })),
      );
      return finish(tx, doc.id, itemsFromResults(doc.id, results), ctx, {
        branchId: branch.id,
        reason: input.reason,
        adjustmentNumber: doc.adjustmentNumber,
      });
    }, STOCK_TX);
    return toAdjustmentDto(adjustment, canSeeCost(actor));
  },

  /**
   * Physical stock count. System quantities are read under row locks, so a
   * sale happening at the same moment cannot skew the variance.
   * Matching lines are recorded (zero change) as evidence of the count.
   */
  async stockCount(input: StockCountInput, actor: AuthUser, ctx: RequestContext) {
    const branch = await prepareBranch(actor, input.branchId);
    const seen = new Set<string>();
    for (const item of input.items) {
      const k = `${item.productId}|${item.batchId ?? ''}`;
      if (seen.has(k))
        throw AppError.badRequest('Each product/batch may appear only once in a count');
      seen.add(k);
    }

    const adjustment = await withTransaction(async (tx) => {
      const products = await tx.product.findMany({
        where: { id: { in: input.items.map((i) => i.productId) } },
        select: {
          id: true,
          name: true,
          trackBatches: true,
          unit: { select: { allowDecimal: true } },
        },
      });
      const productById = new Map(products.map((p) => [p.id, p]));
      const doc = await createAdjustment(tx, branch, 'STOCK_COUNT', input.note, actor);

      // Lock in the same order the ledger uses.
      const sorted = [...input.items].sort((a, b) => a.productId.localeCompare(b.productId));
      const requests: MovementRequest[] = [];
      const unchanged: Prisma.StockAdjustmentItemCreateManyInput[] = [];

      for (const item of sorted) {
        const product = productById.get(item.productId);
        if (!product)
          throw AppError.unprocessable(
            'INVALID_PRODUCT',
            `Product ${item.productId} does not exist`,
          );
        if (product.trackBatches && !item.batchId) {
          throw AppError.unprocessable(
            'BATCH_REQUIRED',
            `${product.name} is batch-tracked: count each batch (batchId)`,
          );
        }
        const counted = toDecimal(item.countedQuantity);
        if (!product.unit.allowDecimal && !counted.isInteger()) {
          throw AppError.unprocessable(
            'WHOLE_QUANTITY_REQUIRED',
            `${product.name} uses whole units only`,
          );
        }

        const inventory = await inventoryLockRepository.lock(tx, branch.id, item.productId);
        let systemQty = toDecimal(inventory.quantity);
        let cost = toDecimal(inventory.averageCost);
        if (item.batchId) {
          const batch = await inventoryLockRepository.lockBatchById(
            tx,
            item.batchId,
            branch.id,
            item.productId,
          );
          if (!batch)
            throw AppError.unprocessable(
              'INVALID_BATCH',
              'Batch does not exist for this product and branch',
            );
          systemQty = toDecimal(batch.quantityRemaining);
          cost = toDecimal(batch.unitCost);
        }

        const variance = counted.minus(systemQty);
        const base = {
          branchId: branch.id,
          productId: item.productId,
          type: (variance.greaterThan(0) ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT') as StockMovementType,
          referenceType: 'STOCK_ADJUSTMENT' as const,
          referenceId: doc.id,
          referenceNo: doc.adjustmentNumber,
          note: `Stock count: system ${systemQty.toString()}, counted ${counted.toString()}`,
          performedById: actor.id,
        };
        if (variance.greaterThan(0)) {
          requests.push({
            ...base,
            direction: 'IN',
            quantity: variance,
            unitCost: item.unitCost ?? cost,
            ...(item.batchId ? { batch: { batchId: item.batchId } } : {}),
          });
        } else if (variance.lessThan(0)) {
          requests.push({
            ...base,
            direction: 'OUT',
            quantity: variance.abs(),
            batchId: item.batchId ?? null,
            allowExpired: true,
          });
        } else {
          const productQty = toDecimal(inventory.quantity);
          unchanged.push({
            stockAdjustmentId: doc.id,
            productId: item.productId,
            batchId: item.batchId ?? null,
            quantityBefore: productQty,
            quantityChange: ZERO,
            quantityAfter: productQty,
            unitCost: cost,
          });
        }
      }

      const results = await stockLedger.apply(tx, requests);
      return finish(tx, doc.id, [...itemsFromResults(doc.id, results), ...unchanged], ctx, {
        branchId: branch.id,
        reason: 'STOCK_COUNT',
        adjustmentNumber: doc.adjustmentNumber,
      });
    }, STOCK_TX);
    return toAdjustmentDto(adjustment, canSeeCost(actor));
  },

  async list(query: ListAdjustmentsQuery, actor: AuthUser) {
    const where: Prisma.StockAdjustmentWhereInput = {};
    const scope = branchScope(actor, query.branchId);
    if (scope) where.branchId = scope;
    if (query.reason) where.reason = query.reason;
    if (query.from || query.to)
      where.createdAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    if (query.search) where.adjustmentNumber = { contains: query.search, mode: 'insensitive' };
    const { items, total } = await stockAdjustmentRepository.list({
      where,
      orderBy: { createdAt: query.sortOrder },
      ...toSkipTake(query),
    });
    const showCost = canSeeCost(actor);
    return {
      items: items.map((a) => toAdjustmentDto(a, showCost)),
      pagination: buildPaginationMeta(query, total),
    };
  },

  async getById(id: string, actor: AuthUser) {
    const adjustment = await stockAdjustmentRepository.findById(id);
    if (!adjustment) throw AppError.notFound('Stock adjustment');
    assertBranchAccess(actor, adjustment.branchId);
    return toAdjustmentDto(adjustment, canSeeCost(actor));
  },
};
