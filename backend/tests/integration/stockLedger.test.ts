/**
 * Stock ledger guarantees, verified against PostgreSQL:
 * movement-per-change, no overselling under concurrency, FEFO, costing,
 * and deadlock-free multi-product locking.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/database.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { stockLedger, type MovementRequest } from '../../src/services/stockLedger.service.js';
import { AppError } from '../../src/utils/AppError.js';
import { withTransaction } from '../../src/utils/transaction.js';
import { addDays, businessDate } from '../../src/utils/time.js';
import { createTestProduct, createTestUser, setupTestDatabase } from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const TX = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };

describe.skipIf(!enabled)('stock ledger', () => {
  let branchId: string;
  let userId: string;

  const base = (productId: string) => ({
    branchId,
    productId,
    referenceType: 'STOCK_ADJUSTMENT' as const,
    performedById: userId,
  });
  const stockIn = (
    productId: string,
    quantity: string,
    unitCost: string,
    batch?: Record<string, unknown>,
  ): MovementRequest => ({
    ...base(productId),
    direction: 'IN',
    type: 'ADJUSTMENT_IN',
    quantity,
    unitCost,
    ...(batch ? { batch } : {}),
  });
  const stockOut = (
    productId: string,
    quantity: string,
    extra: Partial<MovementRequest> = {},
  ): MovementRequest =>
    ({
      ...base(productId),
      direction: 'OUT',
      type: 'SALE',
      referenceType: 'SALE',
      quantity,
      ...extra,
    }) as MovementRequest;
  const apply = (requests: MovementRequest[]) =>
    withTransaction((tx) => stockLedger.apply(tx, requests), TX);

  const inventory = (productId: string) =>
    prisma.inventory.findUniqueOrThrow({ where: { branchId_productId: { branchId, productId } } });

  /** Ledger invariant: Σ movements == on-hand quantity (and == Σ batches when batch-tracked). */
  async function expectConsistent(productId: string, trackBatches = false) {
    const inv = await inventory(productId);
    const moved = await prisma.stockMovement.aggregate({
      where: { branchId, productId },
      _sum: { quantityChange: true },
    });
    expect(moved._sum.quantityChange?.toString() ?? '0').toBe(inv.quantity.toString());
    if (trackBatches) {
      const batches = await prisma.stockBatch.aggregate({
        where: { branchId, productId },
        _sum: { quantityRemaining: true },
      });
      expect(batches._sum.quantityRemaining?.toString()).toBe(inv.quantity.toString());
    }
  }

  beforeAll(async () => {
    ({ mainBranchId: branchId } = await setupTestDatabase());
    userId = (await createTestUser({ role: 'ADMIN', hasAllBranchAccess: true })).user.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('records a movement for every change and keeps a weighted average cost', async () => {
    const product = await createTestProduct();
    await apply([stockIn(product.id, '10', '20')]);
    await apply([stockIn(product.id, '10', '30')]);
    const [sale] = await apply([stockOut(product.id, '5')]);

    const inv = await inventory(product.id);
    expect(inv.quantity.toString()).toBe('15');
    expect(inv.averageCost.toFixed(4)).toBe('25.0000'); // (10×20 + 10×30) / 20
    expect(sale!.costTotal.toFixed(2)).toBe('125.00'); // COGS at average cost

    const movements = await prisma.stockMovement.findMany({
      where: { productId: product.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      movements.map((m) => [
        m.quantityBefore.toString(),
        m.quantityChange.toString(),
        m.quantityAfter.toString(),
      ]),
    ).toEqual([
      ['0', '10', '10'],
      ['10', '10', '20'],
      ['20', '-5', '15'],
    ]);
    await expectConsistent(product.id);
  });

  it('rejects overselling with details and rolls back the whole operation', async () => {
    const a = await createTestProduct();
    const b = await createTestProduct();
    await apply([stockIn(a.id, '3', '10'), stockIn(b.id, '1', '10')]);

    const error = await apply([stockOut(a.id, '2'), stockOut(b.id, '5')]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('INSUFFICIENT_STOCK');
    expect((error as AppError).details).toMatchObject({
      productId: b.id,
      requested: '5',
      available: '1',
    });

    // Line A was not committed either.
    expect((await inventory(a.id)).quantity.toString()).toBe('3');
    await expectConsistent(a.id);
  });

  it('enforces whole units for non-decimal products and allows weighed quantities', async () => {
    const pcs = await createTestProduct();
    const kg = await createTestProduct({ unit: 'kg' });
    const error = await apply([stockIn(pcs.id, '1.5', '10')]).catch((e: unknown) => e);
    expect((error as AppError).code).toBe('WHOLE_QUANTITY_REQUIRED');
    await apply([stockIn(kg.id, '12.345', '100')]);
    await apply([stockOut(kg.id, '0.345')]);
    expect((await inventory(kg.id)).quantity.toString()).toBe('12');
  });

  it('never oversells under concurrent sales of the same product', async () => {
    const product = await createTestProduct();
    await apply([stockIn(product.id, '5', '10')]);

    const attempts = await Promise.allSettled(
      Array.from({ length: 12 }, () => apply([stockOut(product.id, '1')])),
    );
    const succeeded = attempts.filter((r) => r.status === 'fulfilled').length;
    const rejected = attempts.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    expect(succeeded).toBe(5);
    expect(rejected).toHaveLength(7);
    expect(rejected.every((r) => (r.reason as AppError).code === 'INSUFFICIENT_STOCK')).toBe(true);
    expect((await inventory(product.id)).quantity.toString()).toBe('0');
    await expectConsistent(product.id);
  });

  it('does not deadlock when concurrent operations touch products in opposite order', async () => {
    const a = await createTestProduct();
    const b = await createTestProduct();
    await apply([stockIn(a.id, '100', '1'), stockIn(b.id, '100', '1')]);

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        apply(
          i % 2 === 0
            ? [stockOut(a.id, '1'), stockOut(b.id, '1')]
            : [stockOut(b.id, '1'), stockOut(a.id, '1')],
        ),
      ),
    );
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect((await inventory(a.id)).quantity.toString()).toBe('90');
    expect((await inventory(b.id)).quantity.toString()).toBe('90');
  });

  describe('batch-tracked products', () => {
    const today = businessDate();

    it('requires an expiry date for expiry-tracked products', async () => {
      const product = await createTestProduct({ trackExpiry: true });
      const error = await apply([stockIn(product.id, '5', '10', { batchNumber: 'NOEXP' })]).catch(
        (e: unknown) => e,
      );
      expect((error as AppError).code).toBe('EXPIRY_REQUIRED');
    });

    it('sells first-expiring-first-out, skips expired batches and costs each batch', async () => {
      const product = await createTestProduct({ trackExpiry: true });
      await apply([
        stockIn(product.id, '5', '12', { batchNumber: 'LATE', expiryDate: addDays(today, 60) }),
        stockIn(product.id, '3', '10', { batchNumber: 'SOON', expiryDate: addDays(today, 5) }),
        stockIn(product.id, '4', '8', { batchNumber: 'EXPIRED', expiryDate: addDays(today, -1) }),
      ]);

      const [sale] = await apply([stockOut(product.id, '4')]);
      expect(sale!.allocations.map((a) => [a.batchNumber, a.quantity.toString()])).toEqual([
        ['SOON', '3'],
        ['LATE', '1'],
      ]);
      expect(sale!.costTotal.toFixed(2)).toBe('42.00'); // 3×10 + 1×12

      // 4 sellable left (LATE); the expired 4 cannot be sold...
      const error = await apply([stockOut(product.id, '5')]).catch((e: unknown) => e);
      expect((error as AppError).details).toMatchObject({
        available: '4',
        note: 'Expired batches are excluded',
      });

      // ...but can be written off.
      const expired = await prisma.stockBatch.findFirstOrThrow({
        where: { productId: product.id, batchNumber: 'EXPIRED' },
      });
      await apply([
        stockOut(product.id, '4', {
          type: 'EXPIRED',
          batchId: expired.id,
          allowExpired: true,
        } as Partial<MovementRequest>),
      ]);
      await expectConsistent(product.id, true);
    });

    it('keeps average cost equal to the value of remaining batches', async () => {
      const product = await createTestProduct({ trackBatches: true });
      await apply([
        stockIn(product.id, '10', '10', { batchNumber: 'A' }),
        stockIn(product.id, '10', '20', { batchNumber: 'B' }),
      ]);
      await apply([stockOut(product.id, '10')]); // consumes batch A entirely (no expiry → oldest first)
      const inv = await inventory(product.id);
      expect(inv.quantity.toString()).toBe('10');
      expect(inv.averageCost.toFixed(4)).toBe('20.0000');
      await expectConsistent(product.id, true);
    });

    it('adds to an existing batch with a weighted batch cost', async () => {
      const product = await createTestProduct({ trackBatches: true });
      await apply([stockIn(product.id, '10', '10', { batchNumber: 'X1' })]);
      await apply([stockIn(product.id, '10', '14', { batchNumber: 'X1' })]);
      const batch = await prisma.stockBatch.findFirstOrThrow({ where: { productId: product.id } });
      expect(batch.quantityRemaining.toString()).toBe('20');
      expect(batch.quantityReceived.toString()).toBe('20');
      expect(batch.unitCost.toFixed(4)).toBe('12.0000');
      expect(await prisma.stockBatch.count({ where: { productId: product.id } })).toBe(1);
    });
  });
});
