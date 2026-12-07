import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { addDays, businessDate } from '../../src/utils/time.js';
import {
  createSession,
  createTestProduct,
  DEFAULT_PASSWORD,
  setupTestDatabase,
  type Session,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

type Sess = Session & { user: { id: string; email: string } };

describe.skipIf(!enabled)('POS, sales and returns', () => {
  let hq: string;
  let vatId: string;
  let admin: Sess;
  let manager: Sess;
  let cashier: Sess;

  async function product(
    opts: {
      price?: string;
      vat?: boolean;
      stock?: string;
      cost?: string;
      trackExpiry?: boolean;
      batches?: Array<{ n: string; q: string; days: number; cost: string }>;
    } = {},
  ) {
    const p = await createTestProduct({
      sellingPrice: opts.price ?? '100.00',
      trackExpiry: opts.trackExpiry ?? false,
    });
    if (opts.vat)
      await prisma.product.update({ where: { id: p.id }, data: { taxCategoryId: vatId } });
    const items = opts.batches
      ? opts.batches.map((b) => ({
          productId: p.id,
          quantity: b.q,
          unitCost: b.cost,
          batchNumber: b.n,
          expiryDate: addDays(businessDate(), b.days),
        }))
      : opts.stock
        ? [{ productId: p.id, quantity: opts.stock, unitCost: opts.cost ?? '60' }]
        : [];
    if (items.length) {
      await request(app)
        .post(api('/inventory/stock-in'))
        .set(admin.auth)
        .send({ branchId: hq, reason: 'OPENING_STOCK', items })
        .expect(201);
    }
    return prisma.product.findUniqueOrThrow({ where: { id: p.id } });
  }

  const stockOf = async (productId: string) =>
    (
      await prisma.inventory.findUnique({
        where: { branchId_productId: { branchId: hq, productId } },
      })
    )?.quantity.toString() ?? '0';

  const checkout = (session: Session, body: Record<string, unknown>, key?: string) => {
    const req = request(app).post(api('/pos/checkout')).set(session.auth);
    if (key) req.set('Idempotency-Key', key);
    return req.send({ branchId: hq, ...body });
  };

  async function setSetting(key: string, value: unknown) {
    await prisma.businessSetting.updateMany({
      where: { key, branchId: null },
      data: { value: value as never },
    });
  }

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    vatId = (await prisma.taxCategory.findUniqueOrThrow({ where: { code: 'VAT' } })).id;
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    // These tests exercise selling logic; shifts are covered in cashShifts.test.ts.
    await setSetting('pos.requireOpenShift', false);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('quote and checkout', () => {
    it('quotes server-side prices with VAT and stock availability', async () => {
      const p = await product({ price: '19.99', vat: true, stock: '2' });
      const res = await request(app)
        .post(api('/pos/quote'))
        .set(cashier.auth)
        .send({ branchId: hq, items: [{ productId: p.id, quantity: '3' }] });
      expect(res.status).toBe(200);
      expect(res.body.data.totals).toMatchObject({
        subtotal: '59.97',
        taxTotal: '9.00',
        grandTotal: '68.97',
      });
      expect(res.body.data.items[0].stock).toEqual({ available: '2', sufficient: false });
    });

    it('completes a cash sale with change, numbers, stock deduction and cost of goods', async () => {
      const p = await product({ price: '45.50', vat: true, stock: '10', cost: '30' });
      const res = await checkout(cashier, {
        items: [{ code: p.sku, quantity: '2', unitPrice: '0.01' }], // client price is ignored
        payments: [{ method: 'CASH', amount: '200' }],
      });
      expect(res.status).toBe(201);
      const sale = res.body.data;
      expect(sale).toMatchObject({
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        invoiceNumber: expect.stringMatching(/^INV-HQ-\d{4}-\d{6}$/),
        receiptNumber: expect.stringMatching(/^RCP-HQ-\d{4}-\d{6}$/),
        totals: {
          subtotal: '91.00',
          taxTotal: '13.65',
          grandTotal: '104.65',
          amountPaid: '104.65',
          changeDue: '95.35',
          amountDue: '0.00',
          costTotal: null,
        },
        items: [{ unitPrice: '45.50', quantity: '2', unitCost: null }],
        payments: [
          { method: 'CASH', amount: '104.65', tenderedAmount: '200.00', changeAmount: '95.35' },
        ],
      });
      expect(await stockOf(p.id)).toBe('8');

      const stored = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
      expect(stored.costTotal.toFixed(2)).toBe('60.00');
      const movement = await prisma.stockMovement.findFirstOrThrow({
        where: { productId: p.id, type: 'SALE' },
      });
      expect(movement).toMatchObject({
        referenceType: 'SALE',
        referenceId: sale.id,
        referenceNo: sale.invoiceNumber,
      });
      expect(
        await prisma.auditLog.count({ where: { action: 'SALE_COMPLETED', entityId: sale.id } }),
      ).toBe(1);
    });

    it('rejects a sale without enough stock and saves nothing', async () => {
      const p = await product({ stock: '1' });
      const before = await prisma.sale.count();
      const res = await checkout(cashier, {
        items: [{ productId: p.id, quantity: '2' }],
        payments: [{ method: 'CASH', amount: '1000' }],
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({
        code: 'INSUFFICIENT_STOCK',
        details: { available: '1', requested: '2' },
      });
      expect(await prisma.sale.count()).toBe(before);
      expect(await stockOf(p.id)).toBe('1');
    });

    it('takes split payments (mobile money first, then cash) and validates them', async () => {
      const p = await product({ price: '250.00', stock: '5' });
      const missingRef = await checkout(cashier, {
        items: [{ productId: p.id }],
        payments: [
          { method: 'MOBILE_MONEY', amount: '100' },
          { method: 'CASH', amount: '150' },
        ],
      });
      expect(missingRef.body.error.code).toBe('PAYMENT_REFERENCE_REQUIRED');

      const under = await checkout(cashier, {
        items: [{ productId: p.id }],
        payments: [{ method: 'CASH', amount: '249.99' }],
      });
      expect(under.body.error).toMatchObject({
        code: 'INSUFFICIENT_PAYMENT',
        details: { outstanding: '0.01' },
      });

      const res = await checkout(cashier, {
        items: [{ productId: p.id }],
        payments: [
          { method: 'CASH', amount: '200' },
          { method: 'MOBILE_MONEY', amount: '100', reference: 'TB-889912', provider: 'telebirr' },
        ],
      });
      expect(res.status).toBe(201);
      expect(
        res.body.data.payments.map((x: { method: string; amount: string }) => [x.method, x.amount]),
      ).toEqual([
        ['MOBILE_MONEY', '100.00'],
        ['CASH', '150.00'],
      ]);
      expect(res.body.data.totals.changeDue).toBe('50.00');
    });

    it('only lets authorised staff give discounts', async () => {
      const p = await product({ price: '100.00', stock: '5' });
      const body = {
        items: [{ productId: p.id, discount: { type: 'PERCENTAGE', value: '10' } }],
        payments: [{ method: 'CASH', amount: '90' }],
      };
      const denied = await checkout(cashier, body);
      expect(denied.body.error.code).toBe('DISCOUNT_NOT_ALLOWED');
      const ok = await checkout(manager, {
        ...body,
        orderDiscount: { type: 'FIXED', value: '5' },
        payments: [{ method: 'CASH', amount: '85' }],
      });
      expect(ok.status).toBe(201);
      expect(ok.body.data.totals).toMatchObject({
        itemDiscountTotal: '10.00',
        orderDiscountAmount: '5.00',
        grandTotal: '85.00',
      });
    });

    it('is idempotent: a retried checkout returns the original sale and deducts stock once', async () => {
      const p = await product({ price: '10.00', stock: '10' });
      const body = {
        items: [{ productId: p.id, quantity: '3' }],
        payments: [{ method: 'CASH', amount: '30' }],
      };
      const first = await checkout(cashier, body, 'retry-key-0001');
      const second = await checkout(cashier, body, 'retry-key-0001');
      expect(first.status).toBe(201);
      expect(second.status).toBe(200);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.data.id).toBe(first.body.data.id);

      const concurrent = await Promise.all(
        [1, 2, 3].map(() => checkout(cashier, body, 'retry-key-0002')),
      );
      const ids = new Set(concurrent.map((r) => r.body.data?.id));
      expect(ids.size).toBe(1);
      expect(await stockOf(p.id)).toBe('4'); // 10 − 3 − 3

      const otherUser = await checkout(manager, body, 'retry-key-0001');
      expect(otherUser.status).toBe(409);
    });

    it('uses tax-inclusive pricing when configured', async () => {
      await setSetting('tax.pricesIncludeTax', true);
      try {
        const p = await product({ price: '115.00', vat: true, stock: '3' });
        const res = await checkout(cashier, {
          items: [{ productId: p.id }],
          payments: [{ method: 'CASH', amount: '115' }],
        });
        expect(res.body.data.totals).toMatchObject({
          grandTotal: '115.00',
          taxableAmount: '100.00',
          taxTotal: '15.00',
        });
      } finally {
        await setSetting('tax.pricesIncludeTax', false);
      }
    });
  });

  describe('customers: credit and loyalty', () => {
    let customerId: string;

    beforeAll(async () => {
      customerId = (
        await prisma.customer.create({
          data: {
            code: 'C-0001',
            name: 'Almaz Tesfaye',
            creditLimit: '500.00',
            loyaltyCardNo: 'LC-1',
          },
        })
      ).id;
    });

    it('sells on credit within the limit and records the account entry', async () => {
      const p = await product({ price: '200.00', stock: '10' });
      const denied = await checkout(cashier, {
        customerId,
        items: [{ productId: p.id }],
        payments: [{ method: 'CUSTOMER_CREDIT', amount: '200' }],
      });
      expect(denied.body.error.code).toBe('CREDIT_NOT_ALLOWED');

      const res = await checkout(manager, {
        customerId,
        items: [{ productId: p.id }],
        payments: [
          { method: 'CASH', amount: '50' },
          { method: 'CUSTOMER_CREDIT', amount: '150' },
        ],
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        isCreditSale: true,
        paymentStatus: 'PARTIALLY_PAID',
        totals: { amountPaid: '50.00', amountDue: '150.00' },
      });
      const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      expect(customer.currentBalance.toFixed(2)).toBe('150.00');
      const entry = await prisma.customerLedgerEntry.findFirstOrThrow({
        where: { customerId, referenceId: res.body.data.id },
      });
      expect(entry).toMatchObject({ entryType: 'SALE' });
      expect(entry.debit.toFixed(2)).toBe('150.00');

      const over = await checkout(manager, {
        customerId,
        items: [{ productId: p.id, quantity: '2' }],
        payments: [{ method: 'CUSTOMER_CREDIT', amount: '400' }],
      });
      expect(over.body.error).toMatchObject({
        code: 'CREDIT_LIMIT_EXCEEDED',
        details: { available: '350.00' },
      });
    });

    it('awards loyalty points when the programme is enabled', async () => {
      await setSetting('loyalty', {
        enabled: true,
        pointsPerCurrencyUnit: '0.1',
        redeemValuePerPoint: '1',
      });
      try {
        const p = await product({ price: '80.00', stock: '5' });
        const before = (await prisma.customer.findUniqueOrThrow({ where: { id: customerId } }))
          .loyaltyPoints;
        await checkout(cashier, {
          customerId,
          items: [{ productId: p.id }],
          payments: [{ method: 'CASH', amount: '80' }],
        }).expect(201);
        const after = (await prisma.customer.findUniqueOrThrow({ where: { id: customerId } }))
          .loyaltyPoints;
        expect(after.minus(before).toFixed(2)).toBe('8.00');
      } finally {
        await setSetting('loyalty', {
          enabled: false,
          pointsPerCurrencyUnit: '0.01',
          redeemValuePerPoint: '1.00',
        });
      }
    });
  });

  describe('carts: hold, resume and re-pricing', () => {
    it('builds a cart by scanning, merges repeats, holds, resumes and checks out at current prices', async () => {
      const milk = await product({ price: '75.00', stock: '20' });
      const bread = await product({ price: '45.00', stock: '20' });

      const cart = await request(app)
        .post(api('/pos/carts'))
        .set(cashier.auth)
        .send({ branchId: hq, items: [{ code: milk.barcode ?? milk.sku }] });
      expect(cart.status).toBe(201);
      const id = cart.body.data.id as string;
      expect(cart.body.data).toMatchObject({
        status: 'HELD',
        invoiceNumber: null,
        totals: { grandTotal: '75.00' },
      });

      await request(app)
        .post(api(`/pos/carts/${id}/items`))
        .set(cashier.auth)
        .send({ code: milk.sku, quantity: '2' })
        .expect(200);
      const withBread = await request(app)
        .post(api(`/pos/carts/${id}/items`))
        .set(cashier.auth)
        .send({ productId: bread.id });
      expect(withBread.body.data.items.map((i: { quantity: string }) => i.quantity)).toEqual([
        '3',
        '1',
      ]);
      expect(withBread.body.data.totals.grandTotal).toBe('270.00');

      const breadLine = withBread.body.data.items[1].id;
      const removed = await request(app)
        .delete(api(`/pos/carts/${id}/items/${breadLine}`))
        .set(cashier.auth);
      expect(removed.body.data.totals.grandTotal).toBe('225.00');

      const held = await request(app)
        .post(api(`/pos/carts/${id}/hold`))
        .set(cashier.auth)
        .send({ label: 'Customer went to ATM' });
      expect(held.body.data.heldAt).not.toBeNull();
      const parked = await request(app).get(api('/pos/carts?held=true')).set(cashier.auth);
      expect(parked.body.data.map((c: { id: string }) => c.id)).toContain(id);

      // Price changes while the sale is parked; resume and checkout use the new price.
      await prisma.product.update({ where: { id: milk.id }, data: { sellingPrice: '80.00' } });
      const resumed = await request(app)
        .post(api(`/pos/carts/${id}/resume`))
        .set(cashier.auth);
      expect(resumed.body.data).toMatchObject({ heldAt: null, totals: { grandTotal: '240.00' } });

      const paid = await request(app)
        .post(api(`/pos/carts/${id}/checkout`))
        .set(cashier.auth)
        .send({ payments: [{ method: 'CASH', amount: '240' }] });
      expect(paid.status).toBe(201);
      expect(paid.body.data).toMatchObject({
        status: 'COMPLETED',
        totals: { grandTotal: '240.00' },
      });
      expect(await stockOf(milk.id)).toBe('17');

      const again = await request(app)
        .post(api(`/pos/carts/${id}/items`))
        .set(cashier.auth)
        .send({ productId: milk.id });
      expect(again.body.error.code).toBe('SALE_NOT_OPEN');
    });

    it('discards a cart without touching stock', async () => {
      const p = await product({ stock: '5' });
      const cart = await request(app)
        .post(api('/pos/carts'))
        .set(cashier.auth)
        .send({ branchId: hq, items: [{ productId: p.id }] });
      await request(app)
        .delete(api(`/pos/carts/${cart.body.data.id}`))
        .set(cashier.auth)
        .expect(204);
      expect(await prisma.sale.findUnique({ where: { id: cart.body.data.id } })).toBeNull();
      expect(await stockOf(p.id)).toBe('5');
    });

    it('rejects an empty cart at checkout', async () => {
      const cart = await request(app)
        .post(api('/pos/carts'))
        .set(cashier.auth)
        .send({ branchId: hq });
      const res = await request(app)
        .post(api(`/pos/carts/${cart.body.data.id}/checkout`))
        .set(cashier.auth)
        .send({ payments: [] });
      expect(res.body.error.code).toBe('EMPTY_CART');
    });
  });

  describe('cash drawer', () => {
    it('records cash sales in the open shift and can require a shift', async () => {
      const register = await prisma.cashRegister.create({
        data: { branchId: hq, code: 'T1', name: 'Till 1' },
      });
      const shift = await prisma.cashShift.create({
        data: {
          shiftNumber: `SHF-TEST-${Date.now()}`,
          cashRegisterId: register.id,
          branchId: hq,
          cashierId: cashier.user.id,
          openingBalance: '500.00',
        },
      });
      const p = await product({ price: '120.00', stock: '5' });
      const res = await checkout(cashier, {
        items: [{ productId: p.id }],
        payments: [{ method: 'CASH', amount: '200' }],
      });
      const tx = await prisma.cashTransaction.findFirstOrThrow({
        where: { cashShiftId: shift.id, saleId: res.body.data.id },
      });
      expect(tx).toMatchObject({ type: 'CASH_SALE' });
      expect(tx.amount.toFixed(2)).toBe('120.00'); // net of change
      expect(tx.balanceAfter.toFixed(2)).toBe('620.00');

      await prisma.cashShift.update({
        where: { id: shift.id },
        data: { status: 'CLOSED', closedAt: new Date(), expectedCash: '620', actualCash: '620' },
      });
      await setSetting('pos.requireOpenShift', true);
      try {
        const blocked = await checkout(cashier, {
          items: [{ productId: p.id }],
          payments: [{ method: 'CASH', amount: '120' }],
        });
        expect(blocked.body.error.code).toBe('SHIFT_REQUIRED');
      } finally {
        await setSetting('pos.requireOpenShift', false);
      }
    });
  });

  describe('receipts and history', () => {
    it('renders json, thermal text and html receipts', async () => {
      const p = await product({ price: '33.00', vat: true, stock: '5' });
      const sale = (
        await checkout(cashier, {
          items: [{ productId: p.id }],
          payments: [{ method: 'CASH', amount: '50' }],
        })
      ).body.data;

      const json = await request(app)
        .get(api(`/sales/${sale.id}/receipt`))
        .set(cashier.auth);
      expect(json.body.data).toMatchObject({
        receiptNumber: sale.receiptNumber,
        totals: { total: '37.95', change: '12.05' },
        taxBreakdown: [{ rate: '15', tax: '4.95' }],
      });
      const text = await request(app)
        .get(api(`/sales/${sale.id}/receipt?format=text&width=32`))
        .set(cashier.auth);
      expect(text.headers['content-type']).toMatch(/text\/plain/);
      expect(text.text).toContain(sale.receiptNumber);
      expect(text.text).toContain('37.95');
      expect(Math.max(...text.text.split('\n').map((l) => l.length))).toBeLessThanOrEqual(32);
      const html = await request(app)
        .get(api(`/sales/${sale.id}/receipt?format=html`))
        .set(cashier.auth);
      expect(html.text).toMatch(/^<!doctype html>/);
    });

    it('shows cashiers only their own sales; managers see everyone', async () => {
      const p = await product({ stock: '5' });
      const mine = (
        await checkout(manager, {
          items: [{ productId: p.id }],
          payments: [{ method: 'CASH', amount: '100' }],
        })
      ).body.data;
      expect(
        (
          await request(app)
            .get(api(`/sales/${mine.id}`))
            .set(cashier.auth)
        ).status,
      ).toBe(404);
      const list = await request(app).get(api('/sales?limit=100')).set(cashier.auth);
      expect(
        list.body.data.every((s: { cashier: { id: string } }) => s.cashier.id === cashier.user.id),
      ).toBe(true);
      expect(
        (
          await request(app)
            .get(api(`/sales/${mine.id}`))
            .set(manager.auth)
        ).status,
      ).toBe(200);
      const payments = await request(app).get(api('/payments?method=CASH')).set(manager.auth);
      expect(payments.body.data.length).toBeGreaterThan(0);
    });
  });

  describe('cancellation', () => {
    it('requires supervisor authorization, then restocks and refunds', async () => {
      const p = await product({ price: '60.00', stock: '5' });
      const sale = (
        await checkout(cashier, {
          items: [{ productId: p.id, quantity: '2' }],
          payments: [{ method: 'CASH', amount: '120' }],
        })
      ).body.data;
      expect(await stockOf(p.id)).toBe('3');

      const noAuth = await request(app)
        .post(api(`/sales/${sale.id}/cancel`))
        .set(cashier.auth)
        .send({ reason: 'Customer changed mind' });
      expect(noAuth.body.error.code).toBe('AUTHORIZATION_REQUIRED');

      const wrong = await request(app)
        .post(api(`/sales/${sale.id}/cancel`))
        .set(cashier.auth)
        .send({
          reason: 'Customer changed mind',
          authorization: { identifier: manager.user.email, password: 'wrong-pass1' },
        });
      expect(wrong.status).toBe(403);
      expect(
        await prisma.auditLog.count({ where: { action: 'SUPERVISOR_OVERRIDE_FAILED' } }),
      ).toBeGreaterThan(0);

      const res = await request(app)
        .post(api(`/sales/${sale.id}/cancel`))
        .set(cashier.auth)
        .send({
          reason: 'Customer changed mind',
          authorization: { identifier: manager.user.email, password: DEFAULT_PASSWORD },
        });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        status: 'CANCELLED',
        paymentStatus: 'REFUNDED',
        cancelAuthorizedBy: { id: manager.user.id },
        totals: { refundedAmount: '120.00' },
      });
      expect(res.body.data.payments.map((x: { direction: string }) => x.direction)).toEqual([
        'PAYMENT',
        'REFUND',
      ]);
      expect(await stockOf(p.id)).toBe('5');
      const reversal = await prisma.stockMovement.findFirstOrThrow({
        where: { referenceId: sale.id, type: 'SALE_CANCELLATION' },
      });
      expect(reversal.quantityChange.toString()).toBe('2');

      const twice = await request(app)
        .post(api(`/sales/${sale.id}/cancel`))
        .set(manager.auth)
        .send({ reason: 'again' });
      expect(twice.body.error.code).toBe('SALE_NOT_CANCELLABLE');
    });

    it('reverses the customer charge of a cancelled credit sale', async () => {
      const customer = await prisma.customer.create({
        data: { code: 'C-CNL', name: 'Credit Cancel', creditLimit: '1000' },
      });
      const p = await product({ price: '300.00', stock: '2' });
      const sale = (
        await checkout(manager, {
          customerId: customer.id,
          items: [{ productId: p.id }],
          payments: [{ method: 'CUSTOMER_CREDIT', amount: '300' }],
        })
      ).body.data;
      expect(sale.paymentStatus).toBe('PENDING');
      await request(app)
        .post(api(`/sales/${sale.id}/cancel`))
        .set(manager.auth)
        .send({ reason: 'Wrong customer' })
        .expect(200);
      const after = await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
      expect(after.currentBalance.toFixed(2)).toBe('0.00');
    });
  });

  describe('returns', () => {
    it('refunds partial returns exactly, restocks to the original batch and tracks status', async () => {
      const p = await product({
        price: '10.00',
        vat: true,
        trackExpiry: true,
        batches: [{ n: 'RB-1', q: '10', days: 30, cost: '6' }],
      });
      const sale = (
        await checkout(manager, {
          items: [{ productId: p.id, quantity: '3' }],
          orderDiscount: { type: 'FIXED', value: '1' },
          payments: [{ method: 'CASH', amount: '33.35' }],
        })
      ).body.data;
      expect(sale.totals.grandTotal).toBe('33.35'); // (30 − 1) × 1.15
      const line = sale.items[0];

      const first = await request(app)
        .post(api('/sale-returns'))
        .set(manager.auth)
        .send({
          saleId: sale.id,
          reason: 'Leaking',
          refundMethod: 'CASH',
          items: [{ saleItemId: line.id, quantity: '1' }],
        });
      expect(first.status).toBe(201);
      expect(first.body.data.totals.totalRefund).toBe('11.12'); // round(33.35 / 3)
      expect(first.body.data.items[0]).toMatchObject({
        batch: { batchNumber: 'RB-1' },
        restocked: true,
      });
      expect(await stockOf(p.id)).toBe('8');

      const damaged = await request(app)
        .post(api('/sale-returns'))
        .set(manager.auth)
        .send({
          saleId: sale.id,
          reason: 'Crushed',
          refundMethod: 'CASH',
          items: [{ saleItemId: line.id, quantity: '2', condition: 'DAMAGED' }],
        });
      expect(damaged.body.data.totals.totalRefund).toBe('22.23'); // exact remainder: 33.35 − 11.12
      expect(await stockOf(p.id)).toBe('8'); // damaged goods are not restocked

      const fullSale = await request(app)
        .get(api(`/sales/${sale.id}`))
        .set(manager.auth);
      expect(fullSale.body.data).toMatchObject({
        status: 'RETURNED',
        paymentStatus: 'REFUNDED',
        totals: { refundedAmount: '33.35' },
      });

      const tooMany = await request(app)
        .post(api('/sale-returns'))
        .set(manager.auth)
        .send({
          saleId: sale.id,
          reason: 'again',
          refundMethod: 'CASH',
          items: [{ saleItemId: line.id, quantity: '1' }],
        });
      expect(tooMany.body.error.code).toBe('SALE_NOT_RETURNABLE');
    });

    it('needs authorization for cashiers and rejects over-returns', async () => {
      const p = await product({ price: '20.00', stock: '5' });
      const sale = (
        await checkout(cashier, {
          items: [{ productId: p.id, quantity: '2' }],
          payments: [{ method: 'CASH', amount: '40' }],
        })
      ).body.data;
      const body = {
        saleId: sale.id,
        reason: 'Unwanted',
        refundMethod: 'CASH',
        items: [{ saleItemId: sale.items[0].id, quantity: '1' }],
      };
      expect(
        (await request(app).post(api('/sale-returns')).set(cashier.auth).send(body)).body.error
          .code,
      ).toBe('AUTHORIZATION_REQUIRED');

      const over = await request(app)
        .post(api('/sale-returns'))
        .set(manager.auth)
        .send({ ...body, items: [{ saleItemId: sale.items[0].id, quantity: '3' }] });
      expect(over.body.error.code).toBe('INVALID_RETURN_QUANTITY');

      const ok = await request(app)
        .post(api('/sale-returns'))
        .set(cashier.auth)
        .send({
          ...body,
          authorization: { identifier: manager.user.email, password: DEFAULT_PASSWORD },
        });
      expect(ok.status).toBe(201);
      expect(ok.body.data.authorizedBy.id).toBe(manager.user.id);
      expect(
        (
          await request(app)
            .get(api(`/sales/${sale.id}`))
            .set(cashier.auth)
        ).body.data.status,
      ).toBe('PARTIALLY_RETURNED');
    });

    it('applies refunds to the outstanding balance of credit sales first', async () => {
      const customer = await prisma.customer.create({
        data: { code: 'C-RET', name: 'Credit Return', creditLimit: '1000' },
      });
      const p = await product({ price: '100.00', stock: '5' });
      const sale = (
        await checkout(manager, {
          customerId: customer.id,
          items: [{ productId: p.id, quantity: '2' }],
          payments: [
            { method: 'CASH', amount: '50' },
            { method: 'CUSTOMER_CREDIT', amount: '150' },
          ],
        })
      ).body.data;
      const res = await request(app)
        .post(api('/sale-returns'))
        .set(manager.auth)
        .send({
          saleId: sale.id,
          reason: 'Return one',
          refundMethod: 'CASH',
          items: [{ saleItemId: sale.items[0].id, quantity: '1' }],
        });
      expect(res.body.data.totals.totalRefund).toBe('100.00');
      expect(res.body.data.payouts).toEqual([]); // fully absorbed by the balance due
      const after = await request(app)
        .get(api(`/sales/${sale.id}`))
        .set(manager.auth);
      expect(after.body.data.totals.amountDue).toBe('50.00');
      expect(
        (
          await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } })
        ).currentBalance.toFixed(2),
      ).toBe('50.00');
    });

    it('enforces the return window unless overridden', async () => {
      const p = await product({ price: '20.00', stock: '5' });
      const sale = (
        await checkout(manager, {
          items: [{ productId: p.id }],
          payments: [{ method: 'CASH', amount: '20' }],
        })
      ).body.data;
      await prisma.sale.update({
        where: { id: sale.id },
        data: { completedAt: new Date(Date.now() - 30 * 86_400_000) },
      });
      const body = {
        saleId: sale.id,
        reason: 'Late',
        refundMethod: 'CASH',
        items: [{ saleItemId: sale.items[0].id, quantity: '1' }],
      };
      expect(
        (await request(app).post(api('/sale-returns')).set(manager.auth).send(body)).body.error
          .code,
      ).toBe('RETURN_WINDOW_EXPIRED');
      expect(
        (
          await request(app)
            .post(api('/sale-returns'))
            .set(manager.auth)
            .send({ ...body, overrideReturnWindow: true })
        ).status,
      ).toBe(201);
    });
  });

  /**
   * The POS screen (frontend/app/(app)/pos) relies on these fields, in this order
   * of calls. If one is renamed, update frontend/lib/api/pos.ts in the same change.
   */
  describe('frontend contract', () => {
    const keys = (value: object) => Object.keys(value);

    it('supports the scan, quote, hold, resume, checkout and receipt flow', async () => {
      const p = await product({ price: '25.00', vat: true, stock: '50' });

      const found = await request(app)
        .get(api(`/products/lookup?code=${p.sku}&branchId=${hq}`))
        .set(cashier.auth)
        .expect(200);
      expect(keys(found.body.data)).toEqual(expect.arrayContaining(['product', 'price', 'stock']));
      expect(found.body.data.product.unit).toEqual(
        expect.objectContaining({
          abbreviation: expect.any(String),
          allowDecimal: expect.any(Boolean),
        }),
      );

      const search = await request(app)
        .get(
          api(
            `/products?search=${encodeURIComponent(p.name.slice(0, 6))}&isActive=true&limit=8&sortBy=name&sortOrder=asc`,
          ),
        )
        .set(cashier.auth)
        .expect(200);
      expect(keys(search.body.data[0])).toEqual(
        expect.arrayContaining(['id', 'name', 'sku', 'barcode', 'sellingPrice', 'unit']),
      );

      const items = [{ productId: p.id, quantity: '2', discount: null }];
      const quote = await request(app)
        .post(api('/pos/quote'))
        .set(cashier.auth)
        .send({ branchId: hq, customerId: null, orderDiscount: null, items })
        .expect(200);
      expect(keys(quote.body.data)).toEqual(
        expect.arrayContaining(['items', 'totals', 'taxBreakdown', 'pricesIncludeTax']),
      );
      expect(keys(quote.body.data.items[0])).toEqual(
        expect.arrayContaining([
          'productId',
          'unitPrice',
          'discountAmount',
          'lineSubtotal',
          'lineTotal',
          'stock',
        ]),
      );
      expect(keys(quote.body.data.items[0].stock)).toEqual(
        expect.arrayContaining(['available', 'sufficient']),
      );
      expect(keys(quote.body.data.totals)).toEqual(
        expect.arrayContaining(['subtotal', 'discountTotal', 'taxTotal', 'grandTotal']),
      );

      // Hold: create a cart with the lines, then park it with a label.
      const cart = await request(app)
        .post(api('/pos/carts'))
        .set(cashier.auth)
        .send({ branchId: hq, customerId: null, orderDiscount: null, items, note: null })
        .expect(201);
      const held = await request(app)
        .post(api(`/pos/carts/${cart.body.data.id}/hold`))
        .set(cashier.auth)
        .send({ label: 'Blue shirt' });
      expect(held.status).toBeLessThan(300);
      expect(held.body.data.holdLabel).toBe('Blue shirt');

      const list = await request(app)
        .get(api(`/pos/carts?branchId=${hq}&held=true&limit=50`))
        .set(cashier.auth)
        .expect(200);
      const parked = list.body.data.find((c: { id: string }) => c.id === cart.body.data.id);
      expect(keys(parked)).toEqual(
        expect.arrayContaining([
          'id',
          'holdLabel',
          'heldAt',
          'customer',
          'cashier',
          'itemCount',
          'grandTotal',
        ]),
      );

      const resumed = await request(app)
        .post(api(`/pos/carts/${cart.body.data.id}/resume`))
        .set(cashier.auth)
        .send({});
      expect(resumed.status).toBeLessThan(300);
      expect(keys(resumed.body.data.items[0])).toEqual(
        expect.arrayContaining(['productId', 'productName', 'sku', 'quantity', 'discount']),
      );
      expect(keys(resumed.body.data)).toEqual(expect.arrayContaining(['orderDiscount', 'note']));
      await request(app)
        .delete(api(`/pos/carts/${cart.body.data.id}`))
        .set(cashier.auth)
        .expect(204);

      // Checkout and receipt.
      const sale = await checkout(
        cashier,
        {
          customerId: null,
          orderDiscount: null,
          items,
          payments: [{ method: 'CASH', amount: '100.00' }],
          note: null,
        },
        `contract-${Date.now()}`,
      );
      expect(sale.status).toBe(201);
      expect(keys(sale.body.data.totals)).toEqual(
        expect.arrayContaining(['grandTotal', 'changeDue']),
      );

      const receipt = await request(app)
        .get(api(`/sales/${sale.body.data.id}/receipt?format=json`))
        .set(cashier.auth)
        .expect(200);
      expect(keys(receipt.body.data)).toEqual(
        expect.arrayContaining([
          'business',
          'branch',
          'header',
          'footer',
          'currency',
          'receiptNumber',
          'date',
          'cashier',
          'customer',
          'lines',
          'totals',
          'taxBreakdown',
          'payments',
        ]),
      );
      expect(keys(receipt.body.data.totals)).toEqual(
        expect.arrayContaining([
          'subtotal',
          'discount',
          'tax',
          'total',
          'paid',
          'change',
          'balanceDue',
        ]),
      );

      // Shift status: null when the cashier has no open shift.
      const current = await request(app)
        .get(api('/cash-shifts/current'))
        .set(cashier.auth)
        .expect(200);
      expect(current.body.data === null || typeof current.body.data.shiftNumber === 'string').toBe(
        true,
      );
      const registers = await request(app)
        .get(api(`/cash-registers?branchId=${hq}&isActive=true`))
        .set(cashier.auth)
        .expect(200);
      expect(Array.isArray(registers.body.data)).toBe(true);
    });
  });
});
