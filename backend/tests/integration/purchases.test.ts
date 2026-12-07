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

describe.skipIf(!enabled)('suppliers and purchasing', () => {
  let hq: string;
  let admin: Session;
  let manager: Session; // approves, pays
  let stockKeeper: Session; // INVENTORY_MANAGER: drafts, receives, returns
  let cashier: Session;
  let vatId: string;

  const stockOf = async (productId: string) =>
    (
      await prisma.inventory.findUnique({
        where: { branchId_productId: { branchId: hq, productId } },
      })
    )?.quantity.toString() ?? '0';
  const balanceOf = async (supplierId: string) =>
    (await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } })).currentBalance.toFixed(
      2,
    );

  async function newSupplier(body: Record<string, unknown> = {}) {
    const res = await request(app)
      .post(api('/suppliers'))
      .set(stockKeeper.auth)
      .send({ name: `Supplier ${Date.now()}`, ...body });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; code: string };
  }

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    vatId = (await prisma.taxCategory.findUniqueOrThrow({ where: { code: 'VAT' } })).id;
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    stockKeeper = await createSession(app, { role: 'INVENTORY_MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('suppliers', () => {
    it('generates a code and posts the opening balance to the statement', async () => {
      const res = await request(app).post(api('/suppliers')).set(stockKeeper.auth).send({
        name: 'Golden Grain Trading',
        tinNumber: '0012345678',
        paymentTermsDays: 30,
        openingBalance: '1000',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        code: expect.stringMatching(/^SUP-\d{6}$/),
        currentBalance: '1000.00',
        paymentTermsDays: 30,
      });

      const statement = await request(app)
        .get(api(`/suppliers/${res.body.data.id}/statement`))
        .set(manager.auth);
      expect(statement.body.data).toMatchObject({
        openingBalance: '0.00',
        closingBalance: '1000.00',
        entries: [
          { type: 'OPENING_BALANCE', credit: '1000.00', debit: '0.00', balance: '1000.00' },
        ],
      });
    });

    it('enforces permissions', async () => {
      expect((await request(app).get(api('/suppliers')).set(cashier.auth)).status).toBe(403);
      const supplier = await newSupplier();
      const pay = await request(app)
        .post(api(`/suppliers/${supplier.id}/payments`))
        .set(stockKeeper.auth)
        .send({ amount: '10', method: 'CASH' });
      expect(pay.status).toBe(403); // inventory managers cannot pay suppliers
    });

    it('requires a reference for bank transfers and cheques', async () => {
      const supplier = await newSupplier();
      const res = await request(app)
        .post(api(`/suppliers/${supplier.id}/payments`))
        .set(manager.auth)
        .send({ amount: '10', method: 'BANK_TRANSFER' });
      expect(res.status).toBe(422);
    });

    it('deletes unused suppliers and refuses while a balance is outstanding', async () => {
      const unused = await newSupplier();
      expect(
        (
          await request(app)
            .delete(api(`/suppliers/${unused.id}`))
            .set(stockKeeper.auth)
        ).body.data.mode,
      ).toBe('hard');
      const owed = await newSupplier({ openingBalance: '5' });
      expect(
        (
          await request(app)
            .delete(api(`/suppliers/${owed.id}`))
            .set(stockKeeper.auth)
        ).body.error.code,
      ).toBe('BALANCE_OUTSTANDING');
    });
  });

  describe('purchase cycle', () => {
    let supplierId: string;
    let purchaseId: string;
    let oil: { id: string };
    let milk: { id: string };
    let oilLine: string;
    let milkLine: string;

    beforeAll(async () => {
      supplierId = (await newSupplier({ name: 'Cycle Supplier' })).id;
      oil = await createTestProduct({ name: 'Cycle Oil' });
      milk = await createTestProduct({ name: 'Cycle Milk', trackExpiry: true });
      await prisma.product.update({ where: { id: oil.id }, data: { taxCategoryId: vatId } });
    });

    it('drafts an order with server totals and landed cost; only approvers can approve', async () => {
      const res = await request(app)
        .post(api('/purchases'))
        .set(stockKeeper.auth)
        .send({
          supplierId,
          branchId: hq,
          items: [
            { productId: oil.id, quantity: '10', unitCost: '30' }, // VAT 15% from product
            { productId: milk.id, quantity: '20', unitCost: '35', taxRate: '0' },
          ],
          shippingCost: '100',
        });
      expect(res.status).toBe(201);
      purchaseId = res.body.data.id;
      expect(res.body.data).toMatchObject({
        status: 'DRAFT',
        purchaseNumber: expect.stringMatching(/^PO-HQ-\d{4}-\d{6}$/),
        totals: {
          subtotal: '1000.00',
          taxTotal: '45.00',
          shippingCost: '100.00',
          grandTotal: '1145.00',
          amountDue: '0.00',
        },
      });
      const lines = res.body.data.items as Array<{
        id: string;
        product: { id: string };
        landedUnitCost: string;
      }>;
      oilLine = lines.find((l) => l.product.id === oil.id)!.id;
      milkLine = lines.find((l) => l.product.id === milk.id)!.id;
      // Shipping 100 split 300:700 → oil +30 (3.00/unit), milk +70 (3.50/unit)
      expect(lines.find((l) => l.id === oilLine)!.landedUnitCost).toBe('33.0000');
      expect(lines.find((l) => l.id === milkLine)!.landedUnitCost).toBe('38.5000');

      const early = await request(app)
        .post(api(`/purchases/${purchaseId}/receive`))
        .set(stockKeeper.auth)
        .send({ items: [{ purchaseItemId: oilLine, quantity: '1' }] });
      expect(early.body.error.code).toBe('INVALID_PURCHASE_STATUS');

      expect(
        (
          await request(app)
            .post(api(`/purchases/${purchaseId}/approve`))
            .set(stockKeeper.auth)
        ).status,
      ).toBe(403);
      const approved = await request(app)
        .post(api(`/purchases/${purchaseId}/approve`))
        .set(manager.auth);
      expect(approved.body.data).toMatchObject({
        status: 'ORDERED',
        approvedBy: { name: expect.any(String) },
      });

      const edit = await request(app)
        .patch(api(`/purchases/${purchaseId}`))
        .set(stockKeeper.auth)
        .send({ note: 'too late' });
      expect(edit.body.error.code).toBe('INVALID_PURCHASE_STATUS');
    });

    it('receives a partial delivery into stock at landed cost and increases the payable', async () => {
      const noExpiry = await request(app)
        .post(api(`/purchases/${purchaseId}/receive`))
        .set(stockKeeper.auth)
        .send({ items: [{ purchaseItemId: milkLine, quantity: '5' }] });
      expect(noExpiry.body.error.code).toBe('EXPIRY_REQUIRED');

      const res = await request(app)
        .post(api(`/purchases/${purchaseId}/receive`))
        .set(stockKeeper.auth)
        .set('Idempotency-Key', 'grn-cycle-0001')
        .send({
          deliveryNote: 'DN-77',
          items: [
            { purchaseItemId: oilLine, quantity: '4' },
            {
              purchaseItemId: milkLine,
              quantity: '20',
              batchNumber: 'MLK-001',
              expiryDate: addDays(businessDate(), 10),
            },
          ],
        });
      expect(res.status).toBe(201);
      // oil: payable 345 (300 + 45 VAT... + 30 shipping = 375) × 4/10 = 150.00; milk: 770 in full
      expect(res.body.data).toMatchObject({
        status: 'PARTIALLY_RECEIVED',
        totals: { receivedTotal: '920.00', amountDue: '920.00' },
        receipts: [{ receiptNumber: expect.stringMatching(/^GRN-HQ-/), totalCost: '920.00' }],
      });
      expect(await stockOf(oil.id)).toBe('4');
      expect(await stockOf(milk.id)).toBe('20');
      expect(await balanceOf(supplierId)).toBe('920.00');

      const inv = await prisma.inventory.findUniqueOrThrow({
        where: { branchId_productId: { branchId: hq, productId: oil.id } },
      });
      expect(inv.averageCost.toFixed(4)).toBe('33.0000'); // VAT excluded from inventory cost
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: oil.id } })).purchasePrice.toFixed(
          4,
        ),
      ).toBe('33.0000');
      const batch = await prisma.stockBatch.findFirstOrThrow({
        where: { productId: milk.id, batchNumber: 'MLK-001' },
      });
      expect(batch.quantityRemaining.toString()).toBe('20');

      // Retried delivery with the same key does not double-receive.
      const replay = await request(app)
        .post(api(`/purchases/${purchaseId}/receive`))
        .set(stockKeeper.auth)
        .set('Idempotency-Key', 'grn-cycle-0001')
        .send({ items: [{ purchaseItemId: oilLine, quantity: '4' }] });
      expect(replay.status).toBe(200);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(await stockOf(oil.id)).toBe('4');

      const over = await request(app)
        .post(api(`/purchases/${purchaseId}/receive`))
        .set(stockKeeper.auth)
        .send({ items: [{ purchaseItemId: oilLine, quantity: '7' }] });
      expect(over.body.error.code).toBe('OVER_RECEIPT');
    });

    it('completes delivery with values that add up exactly to the order total', async () => {
      for (const quantity of ['3', '3']) {
        await request(app)
          .post(api(`/purchases/${purchaseId}/receive`))
          .set(stockKeeper.auth)
          .send({ items: [{ purchaseItemId: oilLine, quantity }] })
          .expect(201);
      }
      const res = await request(app)
        .get(api(`/purchases/${purchaseId}`))
        .set(manager.auth);
      expect(res.body.data).toMatchObject({
        status: 'RECEIVED',
        totals: { receivedTotal: '1145.00', grandTotal: '1145.00' },
      });
      expect(res.body.data.receipts).toHaveLength(3);
      expect(await balanceOf(supplierId)).toBe('1145.00');
    });

    it('returns goods to the supplier and reduces the payable', async () => {
      const over = await request(app)
        .post(api(`/purchases/${purchaseId}/returns`))
        .set(stockKeeper.auth)
        .send({ reason: 'Damaged', items: [{ purchaseItemId: oilLine, quantity: '11' }] });
      expect(over.body.error.code).toBe('INVALID_RETURN_QUANTITY');

      const res = await request(app)
        .post(api(`/purchases/${purchaseId}/returns`))
        .set(stockKeeper.auth)
        .send({ reason: 'Leaking bottles', items: [{ purchaseItemId: oilLine, quantity: '2' }] });
      expect(res.status).toBe(201);
      expect(res.body.data.totals.returnedTotal).toBe('75.00'); // 375 × 2/10
      expect(res.body.data.returns[0].returnNumber).toMatch(/^PRT-HQ-/);
      expect(await stockOf(oil.id)).toBe('8');
      expect(await balanceOf(supplierId)).toBe('1070.00');
      expect(res.body.data.totals.amountDue).toBe('1070.00');
    });

    it('applies payments to the purchase, tracks status and reconciles the statement', async () => {
      const over = await request(app)
        .post(api(`/suppliers/${supplierId}/payments`))
        .set(manager.auth)
        .send({ amount: '1070.01', method: 'CASH', purchaseId });
      expect(over.body.error).toMatchObject({
        code: 'OVERPAYMENT',
        details: { payable: '1070.00' },
      });

      const part = await request(app)
        .post(api(`/suppliers/${supplierId}/payments`))
        .set(manager.auth)
        .send({ amount: '500', method: 'BANK_TRANSFER', reference: 'CBE-TRX-001', purchaseId });
      expect(part.status).toBe(201);
      expect(part.body.data).toMatchObject({
        paymentNumber: expect.stringMatching(/^SPY-HQ-/),
        amount: '500.00',
      });
      let purchase = (
        await request(app)
          .get(api(`/purchases/${purchaseId}`))
          .set(manager.auth)
      ).body.data;
      expect(purchase).toMatchObject({
        paymentStatus: 'PARTIALLY_PAID',
        totals: { amountPaid: '500.00', amountDue: '570.00' },
      });

      await request(app)
        .post(api(`/suppliers/${supplierId}/payments`))
        .set(manager.auth)
        .send({ amount: '570', method: 'CASH', purchaseId })
        .expect(201);
      purchase = (
        await request(app)
          .get(api(`/purchases/${purchaseId}`))
          .set(manager.auth)
      ).body.data;
      expect(purchase).toMatchObject({ paymentStatus: 'PAID', totals: { amountDue: '0.00' } });
      expect(await balanceOf(supplierId)).toBe('0.00');

      const statement = (
        await request(app)
          .get(api(`/suppliers/${supplierId}/statement`))
          .set(manager.auth)
      ).body.data;
      expect(statement.entries.map((e: { type: string }) => e.type)).toEqual([
        'PURCHASE',
        'PURCHASE',
        'PURCHASE',
        'PURCHASE_RETURN',
        'PAYMENT',
        'PAYMENT',
      ]);
      expect(statement).toMatchObject({
        totalCredit: '1145.00',
        totalDebit: '1145.00',
        closingBalance: '0.00',
      });
    });
  });

  describe('cancel, close and branch scope', () => {
    it('cancels unreceived orders and closes partially received ones', async () => {
      const supplier = await newSupplier();
      const product = await createTestProduct();
      const create = (qty: string) =>
        request(app)
          .post(api('/purchases'))
          .set(stockKeeper.auth)
          .send({
            supplierId: supplier.id,
            branchId: hq,
            items: [{ productId: product.id, quantity: qty, unitCost: '10' }],
          });

      const draft = (await create('5')).body.data;
      const cancelled = await request(app)
        .post(api(`/purchases/${draft.id}/cancel`))
        .set(manager.auth)
        .send({ reason: 'Supplier out of stock' });
      expect(cancelled.body.data.status).toBe('CANCELLED');

      const order = (await create('10')).body.data;
      await request(app)
        .post(api(`/purchases/${order.id}/approve`))
        .set(manager.auth)
        .expect(200);
      await request(app)
        .post(api(`/purchases/${order.id}/receive`))
        .set(stockKeeper.auth)
        .send({ items: [{ purchaseItemId: order.items[0].id, quantity: '4' }] })
        .expect(201);
      expect(
        (
          await request(app)
            .post(api(`/purchases/${order.id}/cancel`))
            .set(manager.auth)
            .send({ reason: 'nope' })
        ).body.error.code,
      ).toBe('INVALID_PURCHASE_STATUS');

      const closed = await request(app)
        .post(api(`/purchases/${order.id}/close`))
        .set(manager.auth)
        .send({ reason: 'Rest discontinued' });
      expect(closed.body.data).toMatchObject({
        status: 'CLOSED',
        totals: { receivedTotal: '40.00', amountDue: '40.00' },
      });
      // Paying what was actually received settles a closed order.
      await request(app)
        .post(api(`/suppliers/${supplier.id}/payments`))
        .set(manager.auth)
        .send({ amount: '40', method: 'CASH', purchaseId: order.id })
        .expect(201);
      expect(
        (
          await request(app)
            .get(api(`/purchases/${order.id}`))
            .set(manager.auth)
        ).body.data.paymentStatus,
      ).toBe('PAID');
    });

    it('sorts purchase and sales lists by every allowed field', async () => {
      for (const sortBy of ['orderDate', 'createdAt', 'grandTotal', 'expectedDate']) {
        for (const sortOrder of ['asc', 'desc']) {
          const res = await request(app)
            .get(api(`/purchases?sortBy=${sortBy}&sortOrder=${sortOrder}`))
            .set(manager.auth);
          expect(res.status, `purchases sortBy=${sortBy}`).toBe(200);
        }
      }
      for (const sortBy of ['completedAt', 'createdAt', 'grandTotal']) {
        const res = await request(app)
          .get(api(`/sales?sortBy=${sortBy}`))
          .set(manager.auth);
        expect(res.status, `sales sortBy=${sortBy}`).toBe(200);
      }
    });

    it('limits purchases to branches the user can access', async () => {
      const other = await prisma.branch.create({
        data: { code: 'PB2', name: 'Purchase Branch 2' },
      });
      const supplier = await newSupplier();
      const product = await createTestProduct();
      const purchase = await request(app)
        .post(api('/purchases'))
        .set(admin.auth)
        .send({
          supplierId: supplier.id,
          branchId: other.id,
          items: [{ productId: product.id, quantity: '1', unitCost: '1' }],
        });
      expect(purchase.status).toBe(201);
      expect(
        (
          await request(app)
            .get(api(`/purchases/${purchase.body.data.id}`))
            .set(manager.auth)
        ).status,
      ).toBe(403);
      const list = await request(app).get(api('/purchases?limit=100')).set(manager.auth);
      expect(
        list.body.data.every((p: { branch: { code: string } }) => p.branch.code === 'HQ'),
      ).toBe(true);
    });
  });
});
