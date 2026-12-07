import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { addDays, businessDate } from '../../src/utils/time.js';
import {
  createSession,
  createTestProduct,
  setupTestDatabase,
  type Session,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;
const today = businessDate();

describe.skipIf(!enabled)('inventory API', () => {
  let hq: string;
  let bole: string;
  let admin: Session;
  let manager: Session; // HQ only
  let cashier: Session;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    bole = (await prisma.branch.create({ data: { code: 'BOLE', name: 'Bole Branch' } })).id;
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'INVENTORY_MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const stockIn = (session: Session, body: Record<string, unknown>) =>
    request(app)
      .post(api('/inventory/stock-in'))
      .set(session.auth)
      .send({ branchId: hq, ...body });

  describe('stock in / out / count', () => {
    it('records opening stock as a numbered adjustment with movements', async () => {
      const product = await createTestProduct();
      const res = await stockIn(manager, {
        reason: 'OPENING_STOCK',
        items: [{ productId: product.id, quantity: '24', unitCost: '18.5' }],
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        adjustmentNumber: expect.stringMatching(new RegExp(`^ADJ-HQ-${today.slice(0, 4)}-\\d{6}$`)),
        reason: 'OPENING_STOCK',
        totalValueChange: '444.00',
        items: [
          { quantityBefore: '0', quantityChange: '24', quantityAfter: '24', unitCost: '18.5000' },
        ],
      });
      const movement = await prisma.stockMovement.findFirstOrThrow({
        where: { productId: product.id },
      });
      expect(movement).toMatchObject({
        type: 'OPENING_STOCK',
        referenceType: 'OPENING',
        referenceId: res.body.data.id,
      });
    });

    it('writes off stock first-expiring-first-out, including expired batches', async () => {
      const product = await createTestProduct({ trackExpiry: true });
      await stockIn(manager, {
        reason: 'OPENING_STOCK',
        items: [
          {
            productId: product.id,
            quantity: '5',
            unitCost: '10',
            batchNumber: 'OLD',
            expiryDate: addDays(today, -2),
          },
          {
            productId: product.id,
            quantity: '5',
            unitCost: '10',
            batchNumber: 'NEW',
            expiryDate: addDays(today, 90),
          },
        ],
      }).expect(201);

      const res = await request(app)
        .post(api('/inventory/stock-out'))
        .set(manager.auth)
        .send({
          branchId: hq,
          reason: 'EXPIRY',
          items: [{ productId: product.id, quantity: '6' }],
        });
      expect(res.status).toBe(201);
      expect(
        res.body.data.items.map((i: { batch: { batchNumber: string }; quantityChange: string }) => [
          i.batch.batchNumber,
          i.quantityChange,
        ]),
      ).toEqual([
        ['OLD', '-5'],
        ['NEW', '-1'],
      ]);
      expect(
        (await prisma.stockMovement.findMany({ where: { productId: product.id, type: 'EXPIRED' } }))
          .length,
      ).toBe(2);
    });

    it('fails a stock-out with INSUFFICIENT_STOCK and changes nothing', async () => {
      const product = await createTestProduct();
      await stockIn(manager, {
        reason: 'FOUND',
        items: [{ productId: product.id, quantity: '2', unitCost: '5' }],
      }).expect(201);
      const res = await request(app)
        .post(api('/inventory/stock-out'))
        .set(manager.auth)
        .send({
          branchId: hq,
          reason: 'DAMAGE',
          items: [{ productId: product.id, quantity: '3' }],
        });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({
        code: 'INSUFFICIENT_STOCK',
        details: { requested: '3', available: '2' },
      });
      expect(await prisma.stockAdjustment.count({ where: { reason: 'DAMAGE' } })).toBe(0);
    });

    it('turns a physical count into variance adjustments (and records matching lines)', async () => {
      const over = await createTestProduct();
      const under = await createTestProduct();
      const exact = await createTestProduct();
      await stockIn(manager, {
        reason: 'OPENING_STOCK',
        items: [over, under, exact].map((p) => ({
          productId: p.id,
          quantity: '10',
          unitCost: '4',
        })),
      }).expect(201);

      const res = await request(app)
        .post(api('/inventory/stock-count'))
        .set(manager.auth)
        .send({
          branchId: hq,
          items: [
            { productId: over.id, countedQuantity: '12' },
            { productId: under.id, countedQuantity: '7' },
            { productId: exact.id, countedQuantity: '10' },
          ],
        });
      expect(res.status).toBe(201);
      expect(res.body.data.reason).toBe('STOCK_COUNT');
      const changes = Object.fromEntries(
        res.body.data.items.map((i: { product: { id: string }; quantityChange: string }) => [
          i.product.id,
          i.quantityChange,
        ]),
      );
      expect(changes).toEqual({ [over.id]: '2', [under.id]: '-3', [exact.id]: '0' });
      expect(res.body.data.totalValueChange).toBe('-4.00'); // (+2 − 3) × 4
    });

    it('requires a batch for counting batch-tracked products', async () => {
      const product = await createTestProduct({ trackBatches: true });
      const res = await request(app)
        .post(api('/inventory/stock-count'))
        .set(manager.auth)
        .send({ branchId: hq, items: [{ productId: product.id, countedQuantity: '1' }] });
      expect(res.body.error.code).toBe('BATCH_REQUIRED');
    });

    it('protects stock operations by permission and branch', async () => {
      const product = await createTestProduct();
      const denied = await request(app)
        .post(api('/inventory/stock-in'))
        .set(cashier.auth)
        .send({
          branchId: hq,
          reason: 'FOUND',
          items: [{ productId: product.id, quantity: '1', unitCost: '1' }],
        });
      expect(denied.status).toBe(403);
      const otherBranch = await stockIn(manager, {
        branchId: bole,
        reason: 'FOUND',
        items: [{ productId: product.id, quantity: '1', unitCost: '1' }],
      });
      expect(otherBranch.body.error.code).toBe('BRANCH_ACCESS_DENIED');
    });
  });

  describe('levels, alerts and valuation', () => {
    let low: { id: string };

    let ok: { id: string };

    beforeAll(async () => {
      low = await createTestProduct({ name: 'Alert Low', minStockLevel: '10' });
      await createTestProduct({ name: 'Alert Out', minStockLevel: '5' });
      ok = await createTestProduct({ name: 'Alert Fine', minStockLevel: '5' });
      const expiring = await createTestProduct({ name: 'Alert Expiring', trackExpiry: true });
      await stockIn(admin, {
        reason: 'OPENING_STOCK',
        items: [
          { productId: low.id, quantity: '3', unitCost: '10' },
          { productId: ok.id, quantity: '50', unitCost: '2' },
          {
            productId: expiring.id,
            quantity: '4',
            unitCost: '1',
            batchNumber: 'EXP-SOON',
            expiryDate: addDays(today, 3),
          },
          {
            productId: expiring.id,
            quantity: '2',
            unitCost: '1',
            batchNumber: 'EXP-PAST',
            expiryDate: addDays(today, -1),
          },
        ],
      }).expect(201);
    });

    it('lists stock with status filters and hides cost from cashiers', async () => {
      const all = await request(app).get(api('/inventory?search=Alert&limit=50')).set(admin.auth);
      const byName = Object.fromEntries(
        all.body.data.map((i: { product: { name: string }; status: string }) => [
          i.product.name,
          i.status,
        ]),
      );
      expect(byName).toMatchObject({
        'Alert Low': 'low_stock',
        'Alert Out': 'out_of_stock',
        'Alert Fine': 'in_stock',
      });
      expect(all.body.meta.branchId).toBe(hq);

      const lowOnly = await request(app)
        .get(api('/inventory?status=low_stock&search=Alert'))
        .set(admin.auth);
      expect(lowOnly.body.data.map((i: { product: { name: string } }) => i.product.name)).toEqual([
        'Alert Low',
      ]);

      const fine = all.body.data.find(
        (i: { product: { name: string } }) => i.product.name === 'Alert Fine',
      );
      expect(fine).toMatchObject({ quantity: '50', averageCost: '2.0000', stockValue: '100.00' });

      const asCashier = await request(app)
        .get(api('/inventory?search=Alert%20Fine'))
        .set(cashier.auth);
      expect(asCashier.body.data[0]).toMatchObject({
        quantity: '50',
        averageCost: null,
        stockValue: null,
      });
    });

    it('reports low, out-of-stock, expiring and expired alerts', async () => {
      const res = await request(app)
        .get(api('/inventory/alerts?expiringWithinDays=7'))
        .set(admin.auth);
      expect(res.status).toBe(200);
      const names = (list: Array<{ product: { name: string } }>) => list.map((i) => i.product.name);
      expect(names(res.body.data.lowStock)).toContain('Alert Low');
      expect(names(res.body.data.outOfStock)).toContain('Alert Out');
      expect(names(res.body.data.lowStock)).not.toContain('Alert Fine');
      expect(
        res.body.data.expiringSoon.map((b: { batchNumber: string }) => b.batchNumber),
      ).toContain('EXP-SOON');
      expect(
        res.body.data.expiringSoon.find(
          (b: { batchNumber: string }) => b.batchNumber === 'EXP-SOON',
        ).daysToExpiry,
      ).toBe(3);
      expect(res.body.data.expired.map((b: { batchNumber: string }) => b.batchNumber)).toContain(
        'EXP-PAST',
      );
      expect(res.body.data.summary.lowStock).toBeGreaterThan(0);
    });

    it('values inventory at average cost and requires financial permission', async () => {
      const res = await request(app)
        .get(api(`/inventory/valuation?branchId=${hq}`))
        .set(admin.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.method).toBe('WEIGHTED_AVERAGE_COST');
      const expected = await prisma.$queryRaw<Array<{ v: string }>>`
        SELECT ROUND(SUM("quantity" * "averageCost"), 2)::text AS v FROM "inventories" WHERE "branchId" = ${hq}::uuid AND "quantity" > 0`;
      expect(res.body.data.totals.costValue).toBe(expected[0]!.v);
      expect((await request(app).get(api('/inventory/valuation')).set(manager.auth)).status).toBe(
        403,
      );
    });

    it("shows a product's stock per branch with batches", async () => {
      const product = await createTestProduct({ trackBatches: true });
      await stockIn(admin, {
        reason: 'FOUND',
        items: [{ productId: product.id, quantity: '7', unitCost: '3', batchNumber: 'PB-1' }],
      }).expect(201);
      const res = await request(app)
        .get(api(`/inventory/products/${product.id}`))
        .set(admin.auth);
      expect(res.body.data).toMatchObject({
        totalQuantity: '7',
        batches: [{ batchNumber: 'PB-1', quantityRemaining: '7' }],
      });
      expect(res.body.data.branches[0]).toMatchObject({ branch: { code: 'HQ' }, quantity: '7' });
    });

    it('sets a branch reorder level that changes the status', async () => {
      const res = await request(app)
        .patch(api(`/inventory/products/${ok.id}`))
        .set(manager.auth)
        .send({ branchId: hq, minStockLevel: '60', binLocation: 'A-03' });
      expect(res.body.data).toMatchObject({
        minStockLevel: '60',
        binLocation: 'A-03',
        usesProductDefault: false,
      });
      const list = await request(app).get(api('/inventory?search=Alert%20Fine')).set(admin.auth);
      expect(list.body.data[0].status).toBe('low_stock');
    });

    it('includes branch stock in the POS scanner lookup', async () => {
      const product = await prisma.product.findUniqueOrThrow({ where: { id: ok.id } });
      const res = await request(app)
        .get(api(`/products/lookup?code=${product.sku}&branchId=${hq}&quantity=60`))
        .set(cashier.auth);
      expect(res.body.data.stock).toEqual({ quantity: '50', available: false });
    });
  });

  describe('transfers', () => {
    it('dispatches, partially receives (with shortage) and carries batch, expiry and cost', async () => {
      const product = await createTestProduct({ trackExpiry: true });
      await stockIn(admin, {
        reason: 'OPENING_STOCK',
        items: [
          {
            productId: product.id,
            quantity: '4',
            unitCost: '10',
            batchNumber: 'T-A',
            expiryDate: addDays(today, 10),
          },
          {
            productId: product.id,
            quantity: '6',
            unitCost: '12',
            batchNumber: 'T-B',
            expiryDate: addDays(today, 40),
          },
        ],
      }).expect(201);

      const created = await request(app)
        .post(api('/stock-transfers'))
        .set(admin.auth)
        .send({
          fromBranchId: hq,
          toBranchId: bole,
          items: [{ productId: product.id, quantity: '6' }],
        });
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({
        status: 'DRAFT',
        transferNumber: expect.stringMatching(/^TRF-HQ-/),
      });

      const dispatched = await request(app)
        .post(api(`/stock-transfers/${created.body.data.id}/dispatch`))
        .set(admin.auth);
      expect(dispatched.body.data.status).toBe('IN_TRANSIT');
      // FEFO split across two batches, each with its own cost.
      const lines = dispatched.body.data.items as Array<{
        id: string;
        batch: { batchNumber: string };
        quantity: string;
        unitCost: string;
      }>;
      expect(lines.map((l) => [l.batch.batchNumber, l.quantity, l.unitCost]).sort()).toEqual([
        ['T-A', '4', '10.0000'],
        ['T-B', '2', '12.0000'],
      ]);
      const hqInv = await prisma.inventory.findUniqueOrThrow({
        where: { branchId_productId: { branchId: hq, productId: product.id } },
      });
      expect(hqInv.quantity.toString()).toBe('4');

      const lineB = lines.find((l) => l.batch.batchNumber === 'T-B')!;
      const received = await request(app)
        .post(api(`/stock-transfers/${created.body.data.id}/receive`))
        .set(admin.auth)
        .send({ items: [{ itemId: lineB.id, quantityReceived: '1' }] }); // T-A received in full by default
      expect(received.status).toBe(200);
      expect(received.body.data.status).toBe('RECEIVED');
      expect(received.body.data.items.find((i: { id: string }) => i.id === lineB.id).shortage).toBe(
        '1',
      );

      const boleBatches = await prisma.stockBatch.findMany({
        where: { branchId: bole, productId: product.id },
        orderBy: { batchNumber: 'asc' },
      });
      expect(
        boleBatches.map((b) => [
          b.batchNumber,
          b.quantityRemaining.toString(),
          b.unitCost.toFixed(2),
          b.expiryDate?.toISOString().slice(0, 10),
        ]),
      ).toEqual([
        ['T-A', '4', '10.00', addDays(today, 10)],
        ['T-B', '1', '12.00', addDays(today, 40)],
      ]);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'STOCK_TRANSFER_RECEIVED', entityId: created.body.data.id },
      });
      expect(audit.metadata).toMatchObject({ shortages: [{ quantity: '1', value: '12.00' }] });

      const again = await request(app)
        .post(api(`/stock-transfers/${created.body.data.id}/receive`))
        .set(admin.auth)
        .send({});
      expect(again.body.error.code).toBe('INVALID_TRANSFER_STATUS');
    });

    it('returns stock to the source when an in-transit transfer is cancelled', async () => {
      const product = await createTestProduct();
      await stockIn(admin, {
        reason: 'FOUND',
        items: [{ productId: product.id, quantity: '10', unitCost: '5' }],
      }).expect(201);
      const created = await request(app)
        .post(api('/stock-transfers'))
        .set(admin.auth)
        .send({
          fromBranchId: hq,
          toBranchId: bole,
          dispatch: true,
          items: [{ productId: product.id, quantity: '4' }],
        });
      expect(created.body.data.status).toBe('IN_TRANSIT');

      const cancelled = await request(app)
        .post(api(`/stock-transfers/${created.body.data.id}/cancel`))
        .set(admin.auth)
        .send({ reason: 'Truck unavailable' });
      expect(cancelled.body.data.status).toBe('CANCELLED');
      const inv = await prisma.inventory.findUniqueOrThrow({
        where: { branchId_productId: { branchId: hq, productId: product.id } },
      });
      expect(inv.quantity.toString()).toBe('10');
      const types = (
        await prisma.stockMovement.findMany({
          where: { referenceId: created.body.data.id },
          orderBy: { createdAt: 'asc' },
        })
      ).map((m) => m.type);
      expect(types).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('requires access to the source to dispatch and to the destination to receive', async () => {
      const product = await createTestProduct();
      const res = await request(app)
        .post(api('/stock-transfers'))
        .set(manager.auth)
        .send({
          fromBranchId: bole,
          toBranchId: hq,
          items: [{ productId: product.id, quantity: '1' }],
        });
      expect(res.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      await stockIn(admin, {
        reason: 'FOUND',
        items: [{ productId: product.id, quantity: '1', unitCost: '1' }],
      }).expect(201);
      const toBole = await request(app)
        .post(api('/stock-transfers'))
        .set(manager.auth)
        .send({
          fromBranchId: hq,
          toBranchId: bole,
          dispatch: true,
          items: [{ productId: product.id, quantity: '1' }],
        });
      expect(toBole.status).toBe(201);
      const receive = await request(app)
        .post(api(`/stock-transfers/${toBole.body.data.id}/receive`))
        .set(manager.auth)
        .send({});
      expect(receive.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      const same = await request(app)
        .post(api('/stock-transfers'))
        .set(admin.auth)
        .send({
          fromBranchId: hq,
          toBranchId: hq,
          items: [{ productId: product.id, quantity: '1' }],
        });
      expect(same.status).toBe(422);
    });
  });

  describe('stock movements', () => {
    it('lists the immutable ledger with filters, and every movement is consistent', async () => {
      const product = await createTestProduct();
      await stockIn(admin, {
        reason: 'FOUND',
        items: [{ productId: product.id, quantity: '8', unitCost: '2' }],
      }).expect(201);
      await request(app)
        .post(api('/inventory/stock-out'))
        .set(admin.auth)
        .send({ branchId: hq, reason: 'THEFT', items: [{ productId: product.id, quantity: '3' }] })
        .expect(201);

      const res = await request(app)
        .get(api(`/stock-movements?productId=${product.id}&sortOrder=asc`))
        .set(admin.auth);
      expect(res.status).toBe(200);
      expect(
        res.body.data.map((m: { type: string; quantityChange: string; quantityAfter: string }) => [
          m.type,
          m.quantityChange,
          m.quantityAfter,
        ]),
      ).toEqual([
        ['ADJUSTMENT_IN', '8', '8'],
        ['ADJUSTMENT_OUT', '-3', '5'],
      ]);
      expect(res.body.data[0]).toMatchObject({
        referenceType: 'STOCK_ADJUSTMENT',
        referenceNo: expect.stringMatching(/^ADJ-HQ-/),
      });

      const filtered = await request(app)
        .get(api('/stock-movements?type=ADJUSTMENT_OUT&limit=100'))
        .set(admin.auth);
      expect(filtered.body.data.every((m: { type: string }) => m.type === 'ADJUSTMENT_OUT')).toBe(
        true,
      );

      // Global invariant across every product and branch.
      const mismatches = await prisma.$queryRaw<Array<{ n: bigint }>>`
        SELECT COUNT(*)::bigint AS n FROM "inventories" i
        LEFT JOIN (SELECT "branchId", "productId", SUM("quantityChange") AS s FROM "stock_movements" GROUP BY 1, 2) m
          ON m."branchId" = i."branchId" AND m."productId" = i."productId"
        WHERE i."quantity" <> COALESCE(m.s, 0)`;
      expect(Number(mismatches[0]!.n)).toBe(0);
    });

    it('requires stock_movements:view and limits results to accessible branches', async () => {
      expect((await request(app).get(api('/stock-movements')).set(cashier.auth)).status).toBe(403);
      const res = await request(app).get(api('/stock-movements?limit=100')).set(manager.auth);
      const branches = new Set(
        res.body.data.map((m: { branch: { code: string } }) => m.branch.code),
      );
      expect([...branches].every((code) => code === 'HQ')).toBe(true);
    });
  });
});
