/**
 * Reports are verified against a hand-computed scenario (HQ branch, today):
 *  Product A: price 100, VAT 15%, cost 60      Product B: price 50, no VAT, cost 30
 *  Sale 1 (admin):   2×A + 1×B, cash        → subtotal 250, VAT 30, total 280, cost 150
 *  Sale 2 (manager): 4×B, 10% order discount, card → 180, VAT 0, cost 120
 *  Sale 3 (manager): 1×A, cash, then CANCELLED (excluded from sales)
 *  Return on sale 1: 1×A resellable → refund 115 (VAT 15), restocked cost 60
 *  Expense: 80 incl. 10 recoverable tax → 70 operating expense
 *  Damage write-off: 1×B → stock loss 30
 *  Other branch: 1×A (115) — excluded when filtering by HQ
 *
 *  Gross sales 460 · VAT collected 30 − 15 = 15 · Net revenue (460−30) − (115−15) = 330
 *  COGS 150 + 120 − 60 = 210 · Gross profit 120 (36.36%)
 *  Net profit 120 − 70 − 30 = 20 (6.06%)
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { addDays, businessDate } from '../../src/utils/time.js';
import { parseCsvWithHeader } from '../../src/utils/csv.js';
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

describe.skipIf(!enabled)('reports and dashboard', () => {
  let hq: string;
  let other: string;
  let admin: Session;
  let manager: Session;
  let stockKeeper: Session; // reports:view, no reports:financial
  let cashier: Session;
  let productA: string;
  let productB: string;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    other = (await prisma.branch.create({ data: { code: 'RPT2', name: 'Report Branch 2' } })).id;
    await prisma.businessSetting.updateMany({
      where: { key: 'pos.requireOpenShift' },
      data: { value: false },
    });
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    stockKeeper = await createSession(app, { role: 'INVENTORY_MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });

    const vat = await prisma.taxCategory.findUniqueOrThrow({ where: { code: 'VAT' } });
    productA = (await createTestProduct({ name: 'Report A', sellingPrice: '100.00' })).id;
    productB = (await createTestProduct({ name: 'Report B', sellingPrice: '50.00' })).id;
    await prisma.product.update({ where: { id: productA }, data: { taxCategoryId: vat.id } });
    const drinks = await prisma.category.create({
      data: { name: 'Report Drinks', slug: 'report-drinks' },
    });
    await prisma.product.update({ where: { id: productB }, data: { categoryId: drinks.id } });

    const stockIn = (branchId: string, items: unknown[]) =>
      request(app)
        .post(api('/inventory/stock-in'))
        .set(admin.auth)
        .send({ branchId, reason: 'OPENING_STOCK', items })
        .expect(201);
    await stockIn(hq, [
      { productId: productA, quantity: '20', unitCost: '60' },
      { productId: productB, quantity: '20', unitCost: '30' },
    ]);
    await stockIn(other, [{ productId: productA, quantity: '5', unitCost: '60' }]);

    const checkout = (session: Session, body: Record<string, unknown>) =>
      request(app).post(api('/pos/checkout')).set(session.auth).send(body).expect(201);
    const sale1 = (
      await checkout(admin, {
        branchId: hq,
        items: [{ productId: productA, quantity: '2' }, { productId: productB }],
        payments: [{ method: 'CASH', amount: '280' }],
      })
    ).body.data;
    await checkout(manager, {
      branchId: hq,
      items: [{ productId: productB, quantity: '4' }],
      orderDiscount: { type: 'PERCENTAGE', value: '10' },
      payments: [{ method: 'CARD', amount: '180' }],
    });
    const sale3 = (
      await checkout(manager, {
        branchId: hq,
        items: [{ productId: productA }],
        payments: [{ method: 'CASH', amount: '115' }],
      })
    ).body.data;
    await request(app)
      .post(api(`/sales/${sale3.id}/cancel`))
      .set(admin.auth)
      .send({ reason: 'Test cancellation' })
      .expect(200);
    await checkout(admin, {
      branchId: other,
      items: [{ productId: productA }],
      payments: [{ method: 'CASH', amount: '115' }],
    });

    const lineA = sale1.items.find((i: { productId: string }) => i.productId === productA);
    await request(app)
      .post(api('/sale-returns'))
      .set(admin.auth)
      .send({
        saleId: sale1.id,
        reason: 'Unwanted',
        refundMethod: 'CASH',
        items: [{ saleItemId: lineA.id, quantity: '1' }],
      })
      .expect(201);

    const transport = await prisma.expenseCategory.findUniqueOrThrow({
      where: { name: 'Transportation' },
    });
    await request(app)
      .post(api('/expenses'))
      .set(admin.auth)
      .send({
        branchId: hq,
        categoryId: transport.id,
        amount: '80',
        taxAmount: '10',
        paymentMethod: 'CASH',
        description: 'Delivery',
        expenseDate: today,
      })
      .expect(201);
    await request(app)
      .post(api('/inventory/stock-out'))
      .set(admin.auth)
      .send({ branchId: hq, reason: 'DAMAGE', items: [{ productId: productB, quantity: '1' }] })
      .expect(201);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const hqQuery = `branchId=${'$HQ'}`;
  const q = (path: string) => api(path.replace('$HQ', hq));

  it('summarises sales with revenue, VAT, returns and gross profit', async () => {
    const res = await request(app)
      .get(q(`/reports/sales-summary?${hqQuery}`))
      .set(manager.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.sales).toMatchObject({
      transactions: 2,
      grossSales: '460.00',
      discounts: '20.00',
      taxCollected: '15.00',
      returns: '115.00',
      returnCount: 1,
      netRevenue: '330.00',
      averageBasket: '230.00',
      itemsSold: '6',
      cancelledCount: 1,
      cancelledValue: '115.00',
    });
    expect(res.body.data.profit).toEqual({
      costOfGoodsSold: '210.00',
      grossProfit: '120.00',
      grossMarginPercent: '36.36',
    });
    const methods = Object.fromEntries(
      res.body.data.payments.map((p: { method: string; net: string }) => [p.method, p.net]),
    );
    expect(methods).toEqual({ CARD: '180.00', CASH: '165.00' }); // cash 395 in − 230 refunded
  });

  it('covers all accessible branches when no branch is given', async () => {
    const res = await request(app).get(api('/reports/sales-summary')).set(admin.auth);
    expect(res.body.data.sales).toMatchObject({ transactions: 3, grossSales: '575.00' });
    const byBranch = await request(app).get(api('/reports/sales-by-branch')).set(admin.auth);
    expect(
      byBranch.body.data.rows.map((r: { branch: string; grossSales: string }) => [
        r.branch.split(' - ')[0],
        r.grossSales,
      ]),
    ).toEqual([
      ['HQ', '460.00'],
      ['RPT2', '115.00'],
    ]);
    // A branch-limited manager cannot see the other branch.
    expect(
      (
        await request(app)
          .get(api(`/reports/sales-summary?branchId=${other}`))
          .set(manager.auth)
      ).status,
    ).toBe(403);
  });

  it('builds the profit & loss statement', async () => {
    const res = await request(app)
      .get(q(`/reports/profit-loss?${hqQuery}`))
      .set(manager.auth);
    expect(res.body.data).toMatchObject({
      revenue: {
        grossSales: '460.00',
        returns: '115.00',
        taxCollected: '15.00',
        netRevenue: '330.00',
      },
      costOfGoodsSold: '210.00',
      grossProfit: '120.00',
      grossMarginPercent: '36.36',
      operatingExpenses: {
        total: '70.00',
        byCategory: [{ category: 'Transportation', amount: '70.00' }],
      },
      stockAdjustments: { losses: '30.00', gains: '0.00', net: '30.00' },
      netProfit: '20.00',
      netMarginPercent: '6.06',
    });
  });

  it('ranks products and categories net of returns', async () => {
    const res = await request(app)
      .get(q(`/reports/sales-by-product?${hqQuery}`))
      .set(manager.auth);
    expect(
      res.body.data.rows.map((r: Record<string, string>) => [
        r.name,
        r.quantity,
        r.revenue,
        r.cost,
        r.profit,
      ]),
    ).toEqual([
      ['Report B', '5', '230.00', '150.00', '80.00'],
      ['Report A', '1', '100.00', '60.00', '40.00'],
    ]);
    const byQty = await request(app)
      .get(q(`/reports/sales-by-product?${hqQuery}&sortBy=quantity&limit=1`))
      .set(manager.auth);
    expect(byQty.body.data.rows).toHaveLength(1);

    const categories = await request(app)
      .get(q(`/reports/sales-by-category?${hqQuery}`))
      .set(manager.auth);
    expect(
      categories.body.data.rows.map((r: Record<string, string>) => [
        r.category,
        r.revenue,
        r.sharePercent,
      ]),
    ).toEqual([
      ['Report Drinks', '230.00', '69.70'],
      ['Test category', '100.00', '30.30'],
    ]);
  });

  it('reports cashier performance including returns and cancellations', async () => {
    const res = await request(app)
      .get(q(`/reports/sales-by-cashier?${hqQuery}`))
      .set(manager.auth);
    const rows = Object.fromEntries(
      res.body.data.rows.map((r: Record<string, unknown>) => [r.userId, r]),
    );
    const adminId = (
      await prisma.user.findFirstOrThrow({ where: { lastName: { startsWith: 'ADMIN' } } })
    ).id;
    expect(rows[adminId]).toMatchObject({
      transactions: 1,
      grossSales: '280.00',
      returnsCount: 1,
      returnsValue: '115.00',
    });
    const managerRow = Object.values(rows).find(
      (r) =>
        (r as { transactions: number }).transactions === 1 &&
        (r as { grossSales: string }).grossSales === '180.00',
    );
    expect(managerRow).toMatchObject({ discounts: '20.00', cancelledCount: 1 });
  });

  it('produces a continuous daily series and CSV exports', async () => {
    const from = addDays(today, -2);
    const res = await request(app)
      .get(q(`/reports/sales-by-period?${hqQuery}&from=${from}&to=${today}`))
      .set(manager.auth);
    expect(res.body.data.series.map((s: { bucket: string }) => s.bucket)).toEqual([
      from,
      addDays(today, -1),
      today,
    ]);
    expect(res.body.data.series[0]).toMatchObject({ transactions: 0, grossSales: '0.00' });
    expect(res.body.data.series[2]).toMatchObject({
      transactions: 2,
      grossSales: '460.00',
      netRevenue: '330.00',
      grossProfit: '120.00',
    });

    const csv = await request(app)
      .get(q(`/reports/sales-by-product?${hqQuery}&format=csv`))
      .set(manager.auth);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/sales-by-product-.*\.csv/);
    const rows = parseCsvWithHeader(csv.text);
    expect(rows[0]).toMatchObject({ name: 'Report B', revenue: '230.00', profit: '80.00' });

    const monthly = await request(app)
      .get(q(`/reports/sales-by-period?${hqQuery}&groupBy=month`))
      .set(manager.auth);
    expect(monthly.body.data.series.at(-1)).toMatchObject({ transactions: 2 });
  });

  it('reports expenses and purchases', async () => {
    const expenses = await request(app)
      .get(q(`/reports/expenses?${hqQuery}`))
      .set(manager.auth);
    expect(expenses.body.data.totals).toEqual({
      count: 1,
      amount: '80.00',
      tax: '10.00',
      netOfTax: '70.00',
    });
    const purchases = await request(app)
      .get(q(`/reports/purchases?${hqQuery}`))
      .set(manager.auth);
    expect(purchases.body.data.totals).toMatchObject({
      receivedValue: '0.00',
      outstandingPayables: '0.00',
    });
  });

  it('hides cost and profit without reports:financial', async () => {
    const summary = await request(app)
      .get(q(`/reports/sales-summary?${hqQuery}`))
      .set(stockKeeper.auth);
    expect(summary.body.data.sales.netRevenue).toBe('330.00');
    expect(summary.body.data.profit).toEqual({
      costOfGoodsSold: null,
      grossProfit: null,
      grossMarginPercent: null,
    });
    const products = await request(app)
      .get(q(`/reports/sales-by-product?${hqQuery}`))
      .set(stockKeeper.auth);
    expect(products.body.data.rows[0].profit).toBeUndefined();
    expect(products.body.data.columns).not.toContain('profit');
    expect(
      (
        await request(app)
          .get(q(`/reports/sales-by-product?${hqQuery}&sortBy=profit`))
          .set(stockKeeper.auth)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(q(`/reports/profit-loss?${hqQuery}`))
          .set(stockKeeper.auth)
      ).status,
    ).toBe(403);
    expect((await request(app).get(api('/reports/sales-summary')).set(cashier.auth)).status).toBe(
      403,
    );
  });

  it('validates date ranges', async () => {
    const res = await request(app)
      .get(api(`/reports/sales-summary?from=${today}&to=${addDays(today, -1)}`))
      .set(manager.auth);
    expect(res.status).toBe(422);
    const empty = await request(app)
      .get(q(`/reports/sales-summary?${hqQuery}&from=2020-01-01&to=2020-01-31`))
      .set(manager.auth);
    expect(empty.body.data.sales).toMatchObject({
      transactions: 0,
      grossSales: '0.00',
      netRevenue: '0.00',
    });
  });

  describe('dashboard', () => {
    it('shows today and month-to-date KPIs, stock indicators and balances', async () => {
      const res = await request(app)
        .get(q(`/dashboard/summary?${hqQuery}`))
        .set(manager.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.today).toMatchObject({
        transactions: 2,
        grossSales: '460.00',
        netRevenue: '330.00',
        returns: '115.00',
        expenses: '70.00',
        grossProfit: '120.00',
        netProfit: '20.00',
      });
      expect(res.body.data.monthToDate).toMatchObject({ transactions: 2, purchases: '0.00' });
      expect(res.body.data.inventory.totalProducts).toBeGreaterThanOrEqual(2);
      // A: 20 − 2 + 1 (return) = 19 at 60; B: 20 − 5 − 1 (damage) = 14 at 30 → 1140 + 420
      expect(res.body.data.inventory.stockValue).toBe('1560.00');
      expect(res.body.data.balances).toMatchObject({ receivables: '0.00', payables: '0.00' });

      const limited = await request(app)
        .get(q(`/dashboard/summary?${hqQuery}`))
        .set(stockKeeper.auth);
      expect(limited.body.data.today.grossProfit).toBeNull();
      expect(limited.body.data.inventory.stockValue).toBeNull();
      expect(limited.body.data.balances).toBeNull();
    });

    it('serves chart, best sellers, recent transactions and payment mix', async () => {
      const chart = await request(app)
        .get(q(`/dashboard/sales-chart?${hqQuery}&days=7`))
        .set(manager.auth);
      expect(chart.body.data.series).toHaveLength(7);
      expect(chart.body.data.series.at(-1).grossSales).toBe('460.00');

      const best = await request(app)
        .get(q(`/dashboard/best-sellers?${hqQuery}`))
        .set(manager.auth);
      expect(best.body.data.products[0]).toMatchObject({
        rank: 1,
        name: 'Report B',
        quantity: '5',
      });

      const recent = await request(app)
        .get(q(`/dashboard/recent-transactions?${hqQuery}&limit=5`))
        .set(manager.auth);
      expect(recent.body.data).toHaveLength(3);
      expect(recent.body.data.map((s: { status: string }) => s.status)).toContain('CANCELLED');

      const mix = await request(app)
        .get(q(`/dashboard/payment-methods?${hqQuery}`))
        .set(manager.auth);
      expect(mix.body.data).toMatchObject({ total: '345.00' });
      expect((await request(app).get(api('/dashboard/summary')).set(cashier.auth)).status).toBe(
        403,
      );
    });
  });

  /**
   * The web app (frontend/lib/api/reports.ts) reads these exact fields. If one
   * is renamed or removed, update the frontend types in the same change.
   */
  describe('frontend contract', () => {
    const keys = (value: object) => Object.keys(value).sort();
    const get = async (path: string) => {
      const res = await request(app).get(q(path)).set(manager.auth);
      expect(res.status).toBe(200);
      return res.body.data;
    };
    const figures = [
      'averageBasket',
      'expenses',
      'grossProfit',
      'grossSales',
      'netProfit',
      'netRevenue',
      'returns',
      'transactions',
    ];
    const seriesRow = [
      'bucket',
      'grossProfit',
      'grossSales',
      'netRevenue',
      'returns',
      'taxCollected',
      'transactions',
    ];

    it('dashboard responses', async () => {
      const summary = await get(`/dashboard/summary?${hqQuery}`);
      expect(keys(summary)).toEqual(
        expect.arrayContaining(['businessDate', 'today', 'monthToDate', 'inventory', 'balances']),
      );
      expect(keys(summary.today)).toEqual(expect.arrayContaining(figures));
      expect(keys(summary.monthToDate)).toEqual(expect.arrayContaining([...figures, 'purchases']));
      expect(keys(summary.inventory)).toEqual(
        expect.arrayContaining(['totalProducts', 'lowStock', 'outOfStock', 'stockValue']),
      );
      expect(keys(summary.balances)).toEqual(
        expect.arrayContaining(['receivables', 'customersOwing', 'payables', 'suppliersOwed']),
      );

      const chart = await get(`/dashboard/sales-chart?${hqQuery}&days=7`);
      expect(keys(chart.series[0])).toEqual(expect.arrayContaining(seriesRow));

      const best = await get(`/dashboard/best-sellers?${hqQuery}`);
      expect(keys(best.products[0])).toEqual(
        expect.arrayContaining(['rank', 'productId', 'name', 'sku', 'quantity', 'revenue']),
      );

      const [sale] = await get(`/dashboard/recent-transactions?${hqQuery}`);
      expect(keys(sale)).toEqual(
        expect.arrayContaining([
          'id',
          'invoiceNumber',
          'status',
          'total',
          'items',
          'cashier',
          'customer',
          'completedAt',
        ]),
      );

      const mix = await get(`/dashboard/payment-methods?${hqQuery}`);
      expect(keys(mix.methods[0])).toEqual(
        expect.arrayContaining(['method', 'count', 'received', 'refunded', 'net', 'sharePercent']),
      );
    });

    it('report responses', async () => {
      const series = await get(`/reports/sales-by-period?${hqQuery}`);
      expect(keys(series)).toEqual(expect.arrayContaining(['period', 'groupBy', 'series']));
      expect(keys(series.series[0])).toEqual(expect.arrayContaining(seriesRow));

      const products = await get(`/reports/sales-by-product?${hqQuery}`);
      expect(keys(products.rows[0])).toEqual(
        expect.arrayContaining(['productId', 'sku', 'name', 'quantity', 'revenue', 'profit']),
      );

      const categories = await get(`/reports/sales-by-category?${hqQuery}`);
      expect(keys(categories.rows[0])).toEqual(
        expect.arrayContaining(['category', 'parent', 'products', 'revenue', 'sharePercent']),
      );

      const cashiers = await get(`/reports/sales-by-cashier?${hqQuery}`);
      expect(keys(cashiers.rows[0])).toEqual(
        expect.arrayContaining([
          'userId',
          'cashier',
          'netRevenue',
          'returnsValue',
          'cancelledCount',
        ]),
      );

      const branches = await get(`/reports/sales-by-branch?${hqQuery}`);
      expect(keys(branches.rows[0])).toEqual(
        expect.arrayContaining(['branchId', 'branch', 'netRevenue', 'grossMarginPercent']),
      );

      const expenses = await get(`/reports/expenses?${hqQuery}`);
      expect(keys(expenses.totals)).toEqual(['amount', 'count', 'netOfTax', 'tax']);

      const purchases = await get(`/reports/purchases?${hqQuery}`);
      expect(keys(purchases.totals)).toEqual(
        expect.arrayContaining(['receivedValue', 'netPurchases', 'outstandingPayables']),
      );

      const pl = await get(`/reports/profit-loss?${hqQuery}`);
      expect(keys(pl)).toEqual(
        expect.arrayContaining([
          'revenue',
          'costOfGoodsSold',
          'grossProfit',
          'operatingExpenses',
          'stockAdjustments',
          'netProfit',
          'netMarginPercent',
        ]),
      );
    });
  });
});
