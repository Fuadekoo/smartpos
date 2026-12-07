import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { businessDate } from '../../src/utils/time.js';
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

describe.skipIf(!enabled)('cash registers, shifts and expenses', () => {
  let hq: string;
  let admin: Sess;
  let manager: Sess;
  let cashier: Sess;
  let cashier2: Sess;
  let accountant: Sess;
  let registerId: string;
  let shiftId: string;
  let productId: string;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    cashier2 = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    accountant = await createSession(app, { role: 'ACCOUNTANT', branchIds: [hq] });
    productId = (await createTestProduct({ sellingPrice: '40.00' })).id;
    await request(app)
      .post(api('/inventory/stock-in'))
      .set(admin.auth)
      .send({
        branchId: hq,
        reason: 'OPENING_STOCK',
        items: [{ productId, quantity: '50', unitCost: '20' }],
      })
      .expect(201);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('shifts', () => {
    it('creates a register and opens one shift per register and per cashier', async () => {
      expect(
        (
          await request(app)
            .post(api('/cash-registers'))
            .set(cashier.auth)
            .send({ code: 'X', name: 'X' })
        ).status,
      ).toBe(403);
      const register = await request(app)
        .post(api('/cash-registers'))
        .set(manager.auth)
        .send({ branchId: hq, code: 'till-1', name: 'Till 1' });
      expect(register.body.data).toMatchObject({ code: 'TILL-1', openShift: null });
      registerId = register.body.data.id;
      const second = await request(app)
        .post(api('/cash-registers'))
        .set(manager.auth)
        .send({ branchId: hq, code: 'TILL-2', name: 'Till 2' });

      const opened = await request(app)
        .post(api('/cash-shifts/open'))
        .set(cashier.auth)
        .send({ cashRegisterId: registerId, openingBalance: '500' });
      expect(opened.status).toBe(201);
      shiftId = opened.body.data.id;
      expect(opened.body.data).toMatchObject({
        status: 'OPEN',
        shiftNumber: expect.stringMatching(/^SHF-HQ-/),
        cash: { openingBalance: '500.00', expectedCash: '500.00' },
      });

      const busyRegister = await request(app)
        .post(api('/cash-shifts/open'))
        .set(cashier2.auth)
        .send({ cashRegisterId: registerId, openingBalance: '0' });
      expect(busyRegister.body.error.code).toBe('SHIFT_ALREADY_OPEN');
      const busyCashier = await request(app)
        .post(api('/cash-shifts/open'))
        .set(cashier.auth)
        .send({ cashRegisterId: second.body.data.id, openingBalance: '0' });
      expect(busyCashier.body.error.code).toBe('SHIFT_ALREADY_OPEN');

      const list = await request(app).get(api('/cash-registers')).set(cashier.auth);
      expect(
        list.body.data.find((r: { id: string }) => r.id === registerId).openShift.cashier.name,
      ).toContain('CASHIER');
    });

    it('requires an open shift to sell by default', async () => {
      const blocked = await request(app)
        .post(api('/pos/checkout'))
        .set(cashier2.auth)
        .send({
          branchId: hq,
          items: [{ productId }],
          payments: [{ method: 'CASH', amount: '40' }],
        });
      expect(blocked.body.error.code).toBe('SHIFT_REQUIRED');
    });

    it('tracks sales, withdrawals and expenses in the drawer', async () => {
      const sell = (payments: unknown[]) =>
        request(app)
          .post(api('/pos/checkout'))
          .set(cashier.auth)
          .send({ branchId: hq, items: [{ productId, quantity: '3' }], payments });
      await sell([{ method: 'CASH', amount: '200' }]).expect(201); // 120 cash, 80 change
      await sell([{ method: 'CARD', amount: '120' }]).expect(201);

      const denied = await request(app)
        .post(api(`/cash-shifts/${shiftId}/cash-movements`))
        .set(cashier.auth)
        .send({ type: 'CASH_OUT', amount: '300', reason: 'To safe' });
      expect(denied.body.error.code).toBe('AUTHORIZATION_REQUIRED');
      const withdrawn = await request(app)
        .post(api(`/cash-shifts/${shiftId}/cash-movements`))
        .set(cashier.auth)
        .send({
          type: 'CASH_OUT',
          amount: '300',
          reason: 'To safe',
          authorization: { identifier: manager.user.email, password: DEFAULT_PASSWORD },
        });
      expect(withdrawn.status).toBe(201);
      expect(withdrawn.body.data.cash).toMatchObject({ cashOut: '300.00', expectedCash: '320.00' });

      const tooMuch = await request(app)
        .post(api(`/cash-shifts/${shiftId}/cash-movements`))
        .set(manager.auth)
        .send({ type: 'CASH_OUT', amount: '1000', reason: 'Oops' });
      expect(tooMuch.body.error.code).toBe('INSUFFICIENT_CASH_IN_DRAWER');
    });

    it('produces a live report with sales by payment method', async () => {
      const report = await request(app).get(api('/cash-shifts/current')).set(cashier.auth);
      expect(report.body.data).toMatchObject({
        cash: {
          openingBalance: '500.00',
          cashSales: '120.00',
          cashOut: '300.00',
          expectedCash: '320.00',
        },
        sales: { completed: 2, grossSales: '240.00' },
      });
      const methods = Object.fromEntries(
        report.body.data.paymentsByMethod.map((m: { method: string; net: string }) => [
          m.method,
          m.net,
        ]),
      );
      expect(methods).toEqual({ CASH: '120.00', CARD: '120.00' });
    });
  });

  describe('expenses', () => {
    let categoryId: string;
    let drawerExpenseId: string;

    beforeAll(async () => {
      categoryId = (
        await prisma.expenseCategory.findUniqueOrThrow({ where: { name: 'Transportation' } })
      ).id;
    });

    it('pays an expense from the drawer and voids it back into the drawer', async () => {
      const created = await request(app).post(api('/expenses')).set(manager.auth).send({
        branchId: hq,
        categoryId,
        amount: '50',
        paymentMethod: 'CASH',
        description: 'Taxi for delivery',
        expenseDate: businessDate(),
        paidFromCashDrawer: true,
      });
      expect(created.body.error.code).toBe('SHIFT_REQUIRED'); // the manager has no open shift

      // Accountants can record expenses but not take cash from a till they don't hold.
      const fromAccountant = await request(app).post(api('/expenses')).set(accountant.auth).send({
        branchId: hq,
        categoryId,
        amount: '80',
        taxAmount: '10.43',
        paymentMethod: 'BANK_TRANSFER',
        reference: 'TRX-9',
        description: 'Fuel',
        expenseDate: businessDate(),
      });
      expect(fromAccountant.status).toBe(201);
      expect(fromAccountant.body.data).toMatchObject({
        expenseNumber: expect.stringMatching(/^EXP-HQ-/),
        paidFromCashDrawer: false,
        amount: '80.00',
      });

      // Give the manager a shift so a drawer expense can be paid.
      const register = await request(app)
        .post(api('/cash-registers'))
        .set(manager.auth)
        .send({ branchId: hq, code: 'MGR', name: 'Office till' });
      const mgrShift = await request(app)
        .post(api('/cash-shifts/open'))
        .set(manager.auth)
        .send({ cashRegisterId: register.body.data.id, openingBalance: '100' });
      const drawer = await request(app).post(api('/expenses')).set(manager.auth).send({
        branchId: hq,
        categoryId,
        amount: '50',
        paymentMethod: 'CASH',
        description: 'Taxi for delivery',
        expenseDate: businessDate(),
        paidFromCashDrawer: true,
      });
      expect(drawer.status).toBe(201);
      drawerExpenseId = drawer.body.data.id;
      let report = (
        await request(app)
          .get(api(`/cash-shifts/${mgrShift.body.data.id}`))
          .set(manager.auth)
      ).body.data;
      expect(report.cash).toMatchObject({ expenses: '50.00', expectedCash: '50.00' });

      expect(
        (
          await request(app)
            .post(api(`/expenses/${drawerExpenseId}/void`))
            .set(cashier.auth)
            .send({ reason: 'Duplicate' })
        ).status,
      ).toBe(403);
      const voided = await request(app)
        .post(api(`/expenses/${drawerExpenseId}/void`))
        .set(manager.auth)
        .send({ reason: 'Duplicate entry' });
      expect(voided.body.data).toMatchObject({ isVoided: true, voidReason: 'Duplicate entry' });
      report = (
        await request(app)
          .get(api(`/cash-shifts/${mgrShift.body.data.id}`))
          .set(manager.auth)
      ).body.data;
      expect(report.cash).toMatchObject({ cashIn: '50.00', expectedCash: '100.00' });

      expect(
        (
          await request(app)
            .post(api(`/expenses/${drawerExpenseId}/void`))
            .set(manager.auth)
            .send({ reason: 'again' })
        ).body.error.code,
      ).toBe('EXPENSE_VOIDED');
      expect(
        (
          await request(app)
            .patch(api(`/expenses/${drawerExpenseId}`))
            .set(manager.auth)
            .send({ description: 'x' })
        ).body.error.code,
      ).toBe('EXPENSE_VOIDED');
    });

    it('lists expenses with totals, excluding voided ones by default', async () => {
      const res = await request(app)
        .get(api(`/expenses?from=${businessDate()}&to=${businessDate()}`))
        .set(accountant.auth);
      expect(res.body.meta.summary).toEqual({ totalAmount: '80.00', totalTax: '10.43' });
      const all = await request(app).get(api('/expenses?includeVoided=true')).set(accountant.auth);
      expect(all.body.meta.summary.totalAmount).toBe('130.00');
    });

    it('protects categories that are in use', async () => {
      const res = await request(app)
        .delete(api(`/expense-categories/${categoryId}`))
        .set(manager.auth);
      expect(res.status).toBe(409);
      const created = await request(app)
        .post(api('/expense-categories'))
        .set(manager.auth)
        .send({ name: 'Security' });
      expect(
        (
          await request(app)
            .delete(api(`/expense-categories/${created.body.data.id}`))
            .set(manager.auth)
        ).status,
      ).toBe(204);
    });
  });

  describe('closing', () => {
    it('closes the shift with the counted cash and reports the difference', async () => {
      const deactivate = await request(app)
        .patch(api(`/cash-registers/${registerId}`))
        .set(manager.auth)
        .send({ isActive: false });
      expect(deactivate.body.error.code).toBe('SHIFT_OPEN');

      expect(
        (
          await request(app)
            .post(api(`/cash-shifts/${shiftId}/close`))
            .set(cashier2.auth)
            .send({ actualCash: '0' })
        ).status,
      ).toBe(404);
      const closed = await request(app)
        .post(api(`/cash-shifts/${shiftId}/close`))
        .set(cashier.auth)
        .send({ actualCash: '315', note: 'Counted twice' });
      expect(closed.status).toBe(200);
      expect(closed.body.data).toMatchObject({
        status: 'CLOSED',
        cash: { expectedCash: '320.00', actualCash: '315.00', difference: '-5.00' },
      });
      expect(closed.body.data.transactions.map((t: { type: string }) => t.type)).toEqual([
        'OPENING_FLOAT',
        'CASH_SALE',
        'CASH_OUT',
      ]);

      expect(
        (
          await request(app)
            .post(api(`/cash-shifts/${shiftId}/close`))
            .set(cashier.auth)
            .send({ actualCash: '315' })
        ).body.error.code,
      ).toBe('SHIFT_CLOSED');
      expect(
        (await request(app).get(api('/cash-shifts/current')).set(cashier.auth)).body.data,
      ).toBeNull();
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'SHIFT_CLOSED', entityId: shiftId },
      });
      expect(audit.metadata).toMatchObject({ difference: '-5.00' });
    });

    it('shows cashiers only their own shifts', async () => {
      const mine = await request(app).get(api('/cash-shifts')).set(cashier2.auth);
      expect(mine.body.data).toHaveLength(0);
      const all = await request(app).get(api('/cash-shifts')).set(manager.auth);
      expect(all.body.data.length).toBeGreaterThanOrEqual(2);
    });
  });
});
