/**
 * Stock ledger — the ONLY code allowed to change inventory quantities.
 *
 * Guarantees, for every call:
 *  - each quantity change writes an immutable StockMovement row in the same
 *    transaction (before/after quantities, unit and total cost, reference);
 *  - inventory rows (and batches) are locked with SELECT ... FOR UPDATE, in a
 *    deterministic (branchId, productId) order, so concurrent sales cannot
 *    oversell and multi-line operations cannot deadlock each other;
 *  - stock never goes negative (checked here, and again by a DB CHECK);
 *  - batch-tracked products consume stock first-expiring-first-out and never
 *    sell expired batches unless explicitly allowed (e.g. expiry write-offs);
 *  - average cost is weighted on receipt; for batch-tracked products it is
 *    recomputed from remaining batches so value always equals Σ batch value.
 *
 * Callers own the transaction (use `withTransaction`) so stock changes commit
 * or roll back together with the sale/purchase/adjustment that caused them.
 */
import { prisma, type TxClient } from '../config/database.js';
import type { StockMovementType, StockReferenceType } from '../generated/prisma/client.js';
import { inventoryLockRepository, type LockedBatch } from '../repositories/inventory.repository.js';
import { AppError } from '../utils/AppError.js';
import { afterCommit } from '../utils/transaction.js';
import { realtime, type StockChangeLine } from './realtime.service.js';
import {
  Decimal,
  roundCost,
  roundMoney,
  toDecimal,
  ZERO,
  type DecimalInput,
} from '../utils/decimal.js';
import { businessDate, formatDateOnly, toDateOnly } from '../utils/time.js';

export interface InboundBatch {
  /** Add to an existing batch. */
  batchId?: string;
  /** Or identify/create a batch by number (auto-generated when omitted). */
  batchNumber?: string;
  lotNumber?: string | null;
  expiryDate?: string | Date | null;
  manufactureDate?: string | Date | null;
}

interface BaseRequest {
  branchId: string;
  productId: string;
  /** Positive magnitude; direction is given by `direction`. */
  quantity: DecimalInput;
  type: StockMovementType;
  referenceType: StockReferenceType;
  referenceId?: string | null;
  referenceNo?: string | null;
  note?: string | null;
  performedById: string;
}

export interface InboundRequest extends BaseRequest {
  direction: 'IN';
  unitCost: DecimalInput;
  batch?: InboundBatch;
}

export interface OutboundRequest extends BaseRequest {
  direction: 'OUT';
  /** Take from this batch only; otherwise FEFO allocation for batch-tracked products. */
  batchId?: string | null;
  /** Allow consuming expired batches (write-offs, returns to supplier). */
  allowExpired?: boolean;
}

export type MovementRequest = InboundRequest | OutboundRequest;

export interface BatchAllocation {
  batchId: string | null;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: Decimal;
  unitCost: Decimal;
}

export interface MovementResult {
  branchId: string;
  productId: string;
  direction: 'IN' | 'OUT';
  quantity: Decimal;
  /** Total cost moved (COGS for sales), rounded to money. */
  costTotal: Decimal;
  /** Effective unit cost (costTotal / quantity, 4 dp). */
  unitCost: Decimal;
  quantityAfter: Decimal;
  allocations: BatchAllocation[];
  movementIds: string[];
}

interface ProductInfo {
  id: string;
  name: string;
  sku: string;
  trackBatches: boolean;
  trackExpiry: boolean;
  allowDecimal: boolean;
}

interface InventoryState {
  id: string;
  quantity: Decimal;
  averageCost: Decimal;
}

const key = (branchId: string, productId: string) => `${branchId}|${productId}`;

function insufficient(
  product: ProductInfo,
  branchId: string,
  requested: Decimal,
  available: Decimal,
) {
  return AppError.unprocessable(
    'INSUFFICIENT_STOCK',
    `Insufficient stock for ${product.name} (${product.sku})`,
    {
      productId: product.id,
      sku: product.sku,
      branchId,
      requested: requested.toString(),
      available: Decimal.max(available, ZERO).toString(),
    },
  );
}

async function loadProducts(tx: TxClient, ids: string[]): Promise<Map<string, ProductInfo>> {
  const rows = await tx.product.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      name: true,
      sku: true,
      trackBatches: true,
      trackExpiry: true,
      unit: { select: { allowDecimal: true } },
    },
  });
  return new Map(
    rows.map((p) => [
      p.id,
      {
        id: p.id,
        name: p.name,
        sku: p.sku,
        trackBatches: p.trackBatches,
        trackExpiry: p.trackExpiry,
        allowDecimal: p.unit.allowDecimal,
      },
    ]),
  );
}

async function generateBatchNumber(
  tx: TxClient,
  branchId: string,
  productId: string,
): Promise<string> {
  const base = `B${businessDate().replace(/-/g, '')}`;
  const existing = await tx.stockBatch.count({
    where: { branchId, productId, batchNumber: { startsWith: base } },
  });
  return existing === 0 ? base : `${base}-${existing + 1}`;
}

async function applyInbound(
  tx: TxClient,
  req: InboundRequest,
  product: ProductInfo,
  state: InventoryState,
  quantity: Decimal,
): Promise<{ allocations: BatchAllocation[]; batchIds: Array<string | null> }> {
  const unitCost = roundCost(req.unitCost);
  if (unitCost.isNegative()) throw AppError.badRequest('unitCost cannot be negative');

  if (!product.trackBatches) {
    // Weighted average cost. Negative/zero on-hand stock resets to the new cost.
    const newQty = state.quantity.plus(quantity);
    state.averageCost = state.quantity.lessThanOrEqualTo(0)
      ? unitCost
      : roundCost(
          state.quantity.times(state.averageCost).plus(quantity.times(unitCost)).dividedBy(newQty),
        );
    return {
      allocations: [{ batchId: null, batchNumber: null, expiryDate: null, quantity, unitCost }],
      batchIds: [null],
    };
  }

  const spec = req.batch ?? {};
  let batch: LockedBatch | null = null;
  if (spec.batchId) {
    batch = await inventoryLockRepository.lockBatchById(
      tx,
      spec.batchId,
      req.branchId,
      req.productId,
    );
    if (!batch)
      throw AppError.unprocessable(
        'INVALID_BATCH',
        'Batch does not exist for this product and branch',
      );
  } else if (spec.batchNumber) {
    batch = await inventoryLockRepository.lockBatchByNumber(
      tx,
      req.branchId,
      req.productId,
      spec.batchNumber,
    );
  }

  const expiryDate = spec.expiryDate ? toDateOnly(spec.expiryDate) : null;
  if (!batch && product.trackExpiry && !expiryDate) {
    throw AppError.unprocessable(
      'EXPIRY_REQUIRED',
      `Expiry date is required for ${product.name} (${product.sku})`,
      {
        productId: product.id,
      },
    );
  }

  if (batch) {
    // Receiving more of an existing batch: weighted batch cost.
    const newRemaining = batch.quantityRemaining.plus(quantity);
    const batchCost = batch.quantityRemaining.lessThanOrEqualTo(0)
      ? unitCost
      : roundCost(
          batch.quantityRemaining
            .times(batch.unitCost)
            .plus(quantity.times(unitCost))
            .dividedBy(newRemaining),
        );
    await tx.stockBatch.update({
      where: { id: batch.id },
      data: {
        quantityReceived: { increment: quantity },
        quantityRemaining: newRemaining,
        unitCost: batchCost,
        isActive: true,
        ...(expiryDate && !batch.expiryDate ? { expiryDate } : {}),
      },
    });
    return {
      allocations: [
        {
          batchId: batch.id,
          batchNumber: batch.batchNumber,
          expiryDate: formatDateOnly(batch.expiryDate ?? expiryDate),
          quantity,
          unitCost,
        },
      ],
      batchIds: [batch.id],
    };
  }

  const created = await tx.stockBatch.create({
    data: {
      branchId: req.branchId,
      productId: req.productId,
      batchNumber: spec.batchNumber ?? (await generateBatchNumber(tx, req.branchId, req.productId)),
      lotNumber: spec.lotNumber ?? null,
      expiryDate,
      manufactureDate: spec.manufactureDate ? toDateOnly(spec.manufactureDate) : null,
      quantityReceived: quantity,
      quantityRemaining: quantity,
      unitCost,
    },
    select: { id: true, batchNumber: true },
  });
  return {
    allocations: [
      {
        batchId: created.id,
        batchNumber: created.batchNumber,
        expiryDate: formatDateOnly(expiryDate),
        quantity,
        unitCost,
      },
    ],
    batchIds: [created.id],
  };
}

async function applyOutbound(
  tx: TxClient,
  req: OutboundRequest,
  product: ProductInfo,
  state: InventoryState,
  quantity: Decimal,
): Promise<BatchAllocation[]> {
  if (state.quantity.lessThan(quantity))
    throw insufficient(product, req.branchId, quantity, state.quantity);

  if (!product.trackBatches) {
    return [
      { batchId: null, batchNumber: null, expiryDate: null, quantity, unitCost: state.averageCost },
    ];
  }

  const today = businessDate();
  let candidates: LockedBatch[];
  if (req.batchId) {
    const batch = await inventoryLockRepository.lockBatchById(
      tx,
      req.batchId,
      req.branchId,
      req.productId,
    );
    if (!batch)
      throw AppError.unprocessable(
        'INVALID_BATCH',
        'Batch does not exist for this product and branch',
      );
    if (!req.allowExpired && batch.expiryDate && formatDateOnly(batch.expiryDate)! < today) {
      throw AppError.unprocessable(
        'BATCH_EXPIRED',
        `Batch ${batch.batchNumber} of ${product.name} has expired`,
        {
          batchId: batch.id,
        },
      );
    }
    candidates = [batch];
  } else {
    candidates = await inventoryLockRepository.lockAvailableBatches(
      tx,
      req.branchId,
      req.productId,
      req.allowExpired ? null : today,
    );
  }

  const available = candidates.reduce((sum, b) => sum.plus(b.quantityRemaining), ZERO);
  if (available.lessThan(quantity)) {
    const error = insufficient(product, req.branchId, quantity, available);
    if (!req.allowExpired && !req.batchId) {
      (error.details as Record<string, unknown>).note = 'Expired batches are excluded';
    }
    throw error;
  }

  const allocations: BatchAllocation[] = [];
  let remaining = quantity;
  for (const batch of candidates) {
    if (remaining.lessThanOrEqualTo(0)) break;
    const take = Decimal.min(remaining, batch.quantityRemaining);
    if (take.lessThanOrEqualTo(0)) continue;
    await tx.stockBatch.update({
      where: { id: batch.id },
      data: { quantityRemaining: { decrement: take } },
    });
    allocations.push({
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      expiryDate: formatDateOnly(batch.expiryDate),
      quantity: take,
      unitCost: batch.unitCost,
    });
    remaining = remaining.minus(take);
  }
  return allocations;
}

export const stockLedger = {
  /**
   * Applies movements in order, inside the caller's transaction.
   * Throws AppError INSUFFICIENT_STOCK (with details) if any line cannot be fulfilled;
   * the caller's transaction then rolls everything back.
   */
  async apply(tx: TxClient, requests: MovementRequest[]): Promise<MovementResult[]> {
    if (requests.length === 0) return [];

    const products = await loadProducts(tx, [...new Set(requests.map((r) => r.productId))]);

    // Validate before taking any locks.
    for (const req of requests) {
      const product = products.get(req.productId);
      if (!product)
        throw AppError.unprocessable('INVALID_PRODUCT', `Product ${req.productId} does not exist`);
      const quantity = toDecimal(req.quantity);
      if (quantity.lessThanOrEqualTo(0))
        throw AppError.badRequest('Movement quantity must be greater than zero');
      if (quantity.decimalPlaces() > 3)
        throw AppError.badRequest('Quantities support at most 3 decimal places');
      if (!product.allowDecimal && !quantity.isInteger()) {
        throw AppError.unprocessable(
          'WHOLE_QUANTITY_REQUIRED',
          `${product.name} is sold in whole units only`,
          {
            productId: product.id,
          },
        );
      }
    }

    // Lock every touched inventory row in a deterministic order (deadlock-free).
    const lockOrder = [...new Set(requests.map((r) => key(r.branchId, r.productId)))].sort();
    const states = new Map<string, InventoryState>();
    for (const k of lockOrder) {
      const [branchId, productId] = k.split('|') as [string, string];
      const row = await inventoryLockRepository.lock(tx, branchId, productId);
      states.set(k, {
        id: row.id,
        quantity: toDecimal(row.quantity),
        averageCost: toDecimal(row.averageCost),
      });
    }

    const results: MovementResult[] = [];
    const touchedBatchTracked = new Set<string>();

    for (const req of requests) {
      const product = products.get(req.productId)!;
      const state = states.get(key(req.branchId, req.productId))!;
      const quantity = toDecimal(req.quantity);

      let allocations: BatchAllocation[];
      if (req.direction === 'IN') {
        allocations = (await applyInbound(tx, req, product, state, quantity)).allocations;
      } else {
        allocations = await applyOutbound(tx, req, product, state, quantity);
      }
      if (product.trackBatches) touchedBatchTracked.add(key(req.branchId, req.productId));

      // One movement row per batch allocation, chaining before/after quantities.
      const movementIds: string[] = [];
      let costTotal = ZERO;
      for (const allocation of allocations) {
        const change = req.direction === 'IN' ? allocation.quantity : allocation.quantity.negated();
        const before = state.quantity;
        const after = before.plus(change);
        const lineCost = roundMoney(allocation.quantity.times(allocation.unitCost));
        costTotal = costTotal.plus(lineCost);
        const movement = await tx.stockMovement.create({
          data: {
            branchId: req.branchId,
            productId: req.productId,
            batchId: allocation.batchId,
            type: req.type,
            quantityChange: change,
            quantityBefore: before,
            quantityAfter: after,
            unitCost: roundCost(allocation.unitCost),
            totalCost: lineCost,
            referenceType: req.referenceType,
            referenceId: req.referenceId ?? null,
            referenceNo: req.referenceNo ?? null,
            note: req.note ?? null,
            performedById: req.performedById,
          },
          select: { id: true },
        });
        movementIds.push(movement.id);
        state.quantity = after;
      }

      results.push({
        branchId: req.branchId,
        productId: req.productId,
        direction: req.direction,
        quantity,
        costTotal,
        unitCost: roundCost(costTotal.dividedBy(quantity)),
        quantityAfter: state.quantity,
        allocations,
        movementIds,
      });
    }

    // Persist final inventory state once per row.
    const now = new Date();
    for (const k of lockOrder) {
      const state = states.get(k)!;
      if (touchedBatchTracked.has(k)) {
        const [branchId, productId] = k.split('|') as [string, string];
        const avg = await inventoryLockRepository.batchAverageCost(tx, branchId, productId);
        if (avg) state.averageCost = roundCost(avg);
      }
      await tx.inventory.update({
        where: { id: state.id },
        data: {
          quantity: state.quantity,
          averageCost: state.averageCost,
          lastMovementAt: now,
          version: { increment: 1 },
        },
      });
    }
    announceStockChanges(tx, requests, results, products);
    return results;
  },
};

/** After commit, tells connected clients which branches' stock moved (see realtime.service). */
function announceStockChanges(
  tx: TxClient,
  requests: MovementRequest[],
  results: MovementResult[],
  products: Map<string, ProductInfo>,
): void {
  afterCommit(tx, () => {
    const byBranch = new Map<string, StockChangeLine[]>();
    results.forEach((result, i) => {
      const req = requests[i]!;
      const product = products.get(result.productId);
      const lines = byBranch.get(result.branchId) ?? [];
      lines.push({
        productId: result.productId,
        productName: product?.name ?? '',
        sku: product?.sku ?? '',
        type: req.type,
        direction: result.direction,
        quantity: result.quantity.toFixed(3),
        quantityAfter: result.quantityAfter.toFixed(3),
      });
      byBranch.set(result.branchId, lines);
    });
    const first = requests[0]!;
    void prisma.user
      .findUnique({
        where: { id: first.performedById },
        select: { firstName: true, lastName: true },
      })
      .catch(() => null)
      .then((user) => {
        for (const [branchId, lines] of byBranch) {
          realtime.stockChanged({
            branchId,
            referenceType: first.referenceType,
            referenceNo: first.referenceNo ?? null,
            performedById: first.performedById,
            performedByName: user ? `${user.firstName} ${user.lastName}` : null,
            lines,
            at: new Date().toISOString(),
          });
        }
      });
  });
}
