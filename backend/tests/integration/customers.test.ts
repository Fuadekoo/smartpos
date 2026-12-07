import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import {
  createSession,
  createTestProduct,
  setupTestDatabase,
  type Session,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

describe.skipIf(!enabled)('customers', () => {
  let hq: string;
  let admin: Session;
  let manager: Session;
  let cashier: Session;
  let shiftId: string;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    // Selling and taking cash need an open shift (the default policy).
    const register = await request(app)
      .post(api('/cash-registers'))
      .set(manager.auth)
      .send({ branchId: hq, code: 'CUST-TILL', name: 'Customer till' });
    const shift = await request(app)
      .post(api('/cash-shifts/open'))
      .set(manager.auth)
      .send({ cashRegisterId: register.body.data.id, openingBalance: '0' });
    shiftId = shift.body.data.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('lets cashiers register customers but not grant credit', async () => {
    const plain = await request(app)
      .post(api('/customers'))
      .set(cashier.auth)
      .send({ name: 'Walk-in Regular', phone: '+251 911 000 001' });
    expect(plain.status).toBe(201);
    expect(plain.body.data).toMatchObject({
      code: expect.stringMatching(/^CUS-\d{6}$/),
      creditLimit: '0.00',
      registeredBranch: { code: 'HQ' },
    });

    const credit = await request(app)
      .post(api('/customers'))
      .set(cashier.auth)
      .send({ name: 'Wants credit', creditLimit: '1000' });
    expect(credit.body.error.code).toBe('CREDIT_NOT_ALLOWED');

    const dupPhone = await request(app)
      .post(api('/customers'))
      .set(cashier.auth)
      .send({ name: 'Same phone', phone: '+251 911 000 001' });
    expect(dupPhone.status).toBe(409);

    const found = await request(app).get(api('/customers?search=000 001')).set(cashier.auth);
    expect(found.body.data.map((c: { id: string }) => c.id)).toEqual([plain.body.data.id]);
  });

  describe('credit account and payments', () => {
    let customerId: string;
    let sale1: { id: string; invoiceNumber: string };
    let sale2: { id: string };

    beforeAll(async () => {
      const created = await request(app).post(api('/customers')).set(manager.auth).send({
        name: 'Hotel Ras',
        type: 'BUSINESS',
        tinNumber: '0098765432',
        creditLimit: '2000',
        openingBalance: '50',
        loyaltyCardNo: 'LC-RAS',
      });
      expect(created.status).toBe(201);
      customerId = created.body.data.id;
      expect(created.body.data).toMatchObject({
        currentBalance: '50.00',
        availableCredit: '1950.00',
      });

      const product = await createTestProduct({ sellingPrice: '100.00' });
      await request(app)
        .post(api('/inventory/stock-in'))
        .set(admin.auth)
        .send({
          branchId: hq,
          reason: 'OPENING_STOCK',
          items: [{ productId: product.id, quantity: '10', unitCost: '50' }],
        })
        .expect(201);
      const sell = (quantity: string) =>
        request(app)
          .post(api('/pos/checkout'))
          .set(manager.auth)
          .send({
            branchId: hq,
            customerId,
            items: [{ productId: product.id, quantity }],
            payments: [{ method: 'CUSTOMER_CREDIT', amount: String(Number(quantity) * 100) }],
          });
      sale1 = (await sell('1')).body.data;
      sale2 = (await sell('2')).body.data;
    });

    it('applies payments to the oldest credit sales first and records the cash', async () => {
      expect(
        (
          await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })
        ).currentBalance.toFixed(2),
      ).toBe('350.00');

      const res = await request(app)
        .post(api(`/customers/${customerId}/payments`))
        .set(manager.auth)
        .send({ amount: '250', method: 'CASH' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        paymentNumber: expect.stringMatching(/^CPY-HQ-/),
        appliedTo: [
          { saleId: sale1.id, amount: '100.00' },
          { saleId: sale2.id, amount: '150.00' },
        ],
        unapplied: '0.00',
      });
      const s1 = await prisma.sale.findUniqueOrThrow({ where: { id: sale1.id } });
      const s2 = await prisma.sale.findUniqueOrThrow({ where: { id: sale2.id } });
      expect([s1.paymentStatus, s1.amountDue.toFixed(2)]).toEqual(['PAID', '0.00']);
      expect([s2.paymentStatus, s2.amountDue.toFixed(2)]).toEqual(['PARTIALLY_PAID', '50.00']);

      const drawer = await prisma.cashTransaction.findFirstOrThrow({
        where: { cashShiftId: shiftId, type: 'CUSTOMER_PAYMENT' },
      });
      expect(drawer.amount.toFixed(2)).toBe('250.00');
      expect(
        (
          await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })
        ).currentBalance.toFixed(2),
      ).toBe('100.00');
    });

    it('rejects paying more than a specific sale owes; extra general payment becomes store credit', async () => {
      const over = await request(app)
        .post(api(`/customers/${customerId}/payments`))
        .set(manager.auth)
        .send({ amount: '60', method: 'MOBILE_MONEY', reference: 'TB-1', saleId: sale2.id });
      expect(over.body.error).toMatchObject({
        code: 'OVERPAYMENT',
        details: { amountDue: '50.00' },
      });
      const noRef = await request(app)
        .post(api(`/customers/${customerId}/payments`))
        .set(manager.auth)
        .send({ amount: '10', method: 'BANK_TRANSFER' });
      expect(noRef.status).toBe(422);

      const res = await request(app)
        .post(api(`/customers/${customerId}/payments`))
        .set(manager.auth)
        .send({ amount: '500', method: 'CASH' });
      expect(res.body.data).toMatchObject({
        appliedTo: [{ saleId: sale2.id, amount: '50.00' }],
        unapplied: '450.00',
      });
      expect(
        (
          await request(app)
            .get(api(`/customers/${customerId}`))
            .set(manager.auth)
        ).body.data.currentBalance,
      ).toBe('-400.00');
    });

    it('produces a statement that reconciles to the balance', async () => {
      const res = await request(app)
        .get(api(`/customers/${customerId}/statement`))
        .set(cashier.auth);
      expect(res.body.data.entries.map((e: { type: string }) => e.type)).toEqual([
        'OPENING_BALANCE',
        'SALE',
        'SALE',
        'PAYMENT',
        'PAYMENT',
      ]);
      expect(res.body.data).toMatchObject({
        totalDebit: '350.00',
        totalCredit: '750.00',
        closingBalance: '-400.00',
      });
    });

    it('shows purchase history, statistics and payments', async () => {
      const profile = await request(app)
        .get(api(`/customers/${customerId}`))
        .set(cashier.auth);
      expect(profile.body.data.stats).toMatchObject({ saleCount: 2, totalSpent: '300.00' });
      const sales = await request(app)
        .get(api(`/customers/${customerId}/sales`))
        .set(cashier.auth);
      expect(sales.body.data).toHaveLength(2);
      const payments = await request(app)
        .get(api(`/customers/${customerId}/payments`))
        .set(cashier.auth);
      expect(payments.body.data).toHaveLength(2);
    });

    it('adjusts loyalty points and keeps history', async () => {
      await request(app)
        .post(api(`/customers/${customerId}/loyalty/adjust`))
        .set(manager.auth)
        .send({ points: '25', note: 'Welcome bonus' })
        .expect(200);
      await request(app)
        .post(api(`/customers/${customerId}/loyalty/adjust`))
        .set(manager.auth)
        .send({ points: '-5', note: 'Correction' })
        .expect(200);
      const res = await request(app)
        .get(api(`/customers/${customerId}/loyalty`))
        .set(cashier.auth);
      expect(res.body.meta.balance).toBe('20.00');
      expect(res.body.data.map((t: { points: string }) => t.points)).toEqual(['-5.00', '25.00']);
    });

    it('refuses to delete a customer with a balance and archives one with history', async () => {
      expect(
        (
          await request(app)
            .delete(api(`/customers/${customerId}`))
            .set(manager.auth)
        ).body.error.code,
      ).toBe('BALANCE_OUTSTANDING');
      const quiet = await request(app)
        .post(api('/customers'))
        .set(manager.auth)
        .send({ name: 'Never bought' });
      expect(
        (
          await request(app)
            .delete(api(`/customers/${quiet.body.data.id}`))
            .set(manager.auth)
        ).body.data.mode,
      ).toBe('hard');
    });
  });
});
