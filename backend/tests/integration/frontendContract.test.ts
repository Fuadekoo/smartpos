/**
 * Field-level contract for the web app's sales history, returns and cash
 * shift pages (frontend/lib/api/sales.ts and cash.ts). Each step mirrors a
 * call the pages make; if a field is renamed, update the frontend types too.
 */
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
const keys = (value: object) => Object.keys(value);

describe.skipIf(!enabled)('frontend contract: sales, returns, cash shifts', () => {
  let hq: string;
  let admin: Session;
  let manager: Session;
  let cashier: Session;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('serves the cash shift, sales history and returns pages', async () => {
    // --- Registers (manager adds a till) --------------------------------------
    const register = await request(app)
      .post(api('/cash-registers'))
      .set(manager.auth)
      .send({ branchId: hq, code: 'FRONT-1', name: 'Front till' })
      .expect(201);
    const registers = await request(app)
      .get(api(`/cash-registers?branchId=${hq}`))
      .set(cashier.auth)
      .expect(200);
    expect(keys(registers.body.data[0])).toEqual(
      expect.arrayContaining(['id', 'code', 'name', 'isActive', 'branch', 'openShift']),
    );

    // --- Open a shift, sell for cash ------------------------------------------
    const opened = await request(app)
      .post(api('/cash-shifts/open'))
      .set(cashier.auth)
      .send({ cashRegisterId: register.body.data.id, openingBalance: '500.00' })
      .expect(201);
    expect(keys(opened.body.data)).toEqual(
      expect.arrayContaining([
        'id',
        'shiftNumber',
        'status',
        'register',
        'branch',
        'cashier',
        'openedAt',
        'cash',
      ]),
    );

    const product = await createTestProduct({ sellingPrice: '40.00' });
    await request(app)
      .post(api('/inventory/stock-in'))
      .set(admin.auth)
      .send({
        branchId: hq,
        reason: 'OPENING_STOCK',
        items: [{ productId: product.id, quantity: '10', unitCost: '25' }],
      })
      .expect(201);
    const sale = await request(app)
      .post(api('/pos/checkout'))
      .set(cashier.auth)
      .send({
        branchId: hq,
        items: [{ productId: product.id, quantity: '3' }],
        payments: [{ method: 'CASH', amount: '200.00' }],
      })
      .expect(201);
    const saleId = sale.body.data.id as string;

    // --- Sales list and detail --------------------------------------------------
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const list = await request(app)
      .get(api(`/sales?page=1&limit=20&branchId=${hq}&from=${from}&to=${to}`))
      .set(cashier.auth)
      .expect(200);
    expect(list.body.meta.pagination).toEqual(
      expect.objectContaining({ page: 1, total: 1, totalPages: 1, hasNextPage: false }),
    );
    expect(keys(list.body.data[0])).toEqual(
      expect.arrayContaining([
        'id',
        'receiptNumber',
        'invoiceNumber',
        'status',
        'grandTotal',
        'amountDue',
        'isCreditSale',
        'itemCount',
        'completedAt',
        'cashier',
        'customer',
      ]),
    );
    expect(list.body.data[0].cashier).toEqual(
      expect.objectContaining({ name: expect.any(String) }),
    );

    const detail = await request(app)
      .get(api(`/sales/${saleId}`))
      .set(cashier.auth)
      .expect(200);
    expect(keys(detail.body.data.items[0])).toEqual(
      expect.arrayContaining([
        'id',
        'productName',
        'sku',
        'quantity',
        'returnedQuantity',
        'unitPrice',
        'discountAmount',
        'lineTotal',
      ]),
    );
    expect(keys(detail.body.data.totals)).toEqual(
      expect.arrayContaining([
        'subtotal',
        'discountTotal',
        'taxTotal',
        'grandTotal',
        'amountPaid',
        'changeDue',
        'amountDue',
        'refundedAmount',
      ]),
    );
    expect(keys(detail.body.data.payments[0])).toEqual(
      expect.arrayContaining(['id', 'direction', 'method', 'amount', 'reference', 'paidAt']),
    );

    // --- Return one item (cashier with supervisor sign-off) --------------------
    const managerUser = await prisma.user.findFirstOrThrow({
      where: { role: { name: 'MANAGER' } },
    });
    const ret = await request(app)
      .post(api('/sale-returns'))
      .set(cashier.auth)
      .send({
        saleId,
        reason: 'Customer changed mind',
        refundMethod: 'CASH',
        items: [
          { saleItemId: detail.body.data.items[0].id, quantity: '1', condition: 'RESELLABLE' },
        ],
        authorization: { identifier: managerUser.email, password: 'Passw0rd!123' },
      });
    expect(ret.status).toBe(201);
    expect(keys(ret.body.data)).toEqual(
      expect.arrayContaining([
        'id',
        'returnNumber',
        'sale',
        'branch',
        'customer',
        'reason',
        'refundMethod',
        'totals',
        'items',
        'payouts',
        'processedBy',
        'authorizedBy',
        'createdAt',
      ]),
    );
    expect(keys(ret.body.data.items[0])).toEqual(
      expect.arrayContaining([
        'id',
        'productName',
        'quantity',
        'unitPrice',
        'lineTotal',
        'condition',
        'restocked',
      ]),
    );
    expect(ret.body.data.authorizedBy).toEqual(
      expect.objectContaining({ name: expect.any(String) }),
    );

    const returns = await request(app)
      .get(api(`/sale-returns?saleId=${saleId}&limit=20`))
      .set(manager.auth)
      .expect(200);
    expect(returns.body.data).toHaveLength(1);
    expect(keys(returns.body.data[0].sale)).toEqual(
      expect.arrayContaining(['id', 'receiptNumber', 'invoiceNumber']),
    );

    // --- Cancel a second sale (cashier sells during the shift; manager cancels) ----------------------
    const second = await request(app)
      .post(api('/pos/checkout'))
      .set(cashier.auth)
      .send({
        branchId: hq,
        items: [{ productId: product.id, quantity: '1' }],
        payments: [{ method: 'CARD', amount: '40.00', reference: 'C-1' }],
      });
    expect(second.status).toBe(201);
    const cancelled = await request(app)
      .post(api(`/sales/${second.body.data.id}/cancel`))
      .set(manager.auth)
      .send({ reason: 'Wrong customer' });
    expect(cancelled.status).toBeLessThan(300);
    expect(cancelled.body.data).toEqual(
      expect.objectContaining({
        status: 'CANCELLED',
        cancelReason: 'Wrong customer',
        cancelledAt: expect.any(String),
      }),
    );

    // --- Cash out, X report, close (Z report), history ------------------------
    const moved = await request(app)
      .post(api(`/cash-shifts/${opened.body.data.id}/cash-movements`))
      .set(manager.auth)
      .send({ type: 'CASH_OUT', amount: '100.00', reason: 'Moved to safe' })
      .expect(201);
    expect(keys(moved.body.data.cash)).toEqual(
      expect.arrayContaining([
        'openingBalance',
        'cashSales',
        'cashRefunds',
        'cashIn',
        'cashOut',
        'expectedCash',
        'actualCash',
        'difference',
      ]),
    );

    const current = await request(app)
      .get(api('/cash-shifts/current'))
      .set(cashier.auth)
      .expect(200);
    expect(keys(current.body.data)).toEqual(expect.arrayContaining(['sales', 'paymentsByMethod']));
    expect(keys(current.body.data.sales)).toEqual([
      'completed',
      'cancelled',
      'grossSales',
      'refunds',
    ]);

    const closed = await request(app)
      .post(api(`/cash-shifts/${opened.body.data.id}/close`))
      .set(cashier.auth)
      .send({ actualCash: current.body.data.cash.expectedCash })
      .expect(200);
    expect(closed.body.data).toEqual(
      expect.objectContaining({ status: 'CLOSED', closedAt: expect.any(String) }),
    );
    expect(closed.body.data.cash.difference).toBe('0.00');

    const history = await request(app)
      .get(api(`/cash-shifts?branchId=${hq}&limit=20`))
      .set(manager.auth)
      .expect(200);
    expect(keys(history.body.data[0])).toEqual(
      expect.arrayContaining([
        'id',
        'shiftNumber',
        'status',
        'register',
        'cashier',
        'openedAt',
        'closedAt',
        'expectedCash',
        'difference',
      ]),
    );
    const report = await request(app)
      .get(api(`/cash-shifts/${opened.body.data.id}?includeTransactions=true`))
      .set(manager.auth)
      .expect(200);
    expect(keys(report.body.data.transactions[0])).toEqual(
      expect.arrayContaining(['type', 'amount', 'balanceAfter', 'reason', 'createdAt']),
    );
  });
  it('serves the products and catalog setup pages', async () => {
    const auth = admin.auth;
    const csvLines = (...rows: string[]) => rows.join('\n');

    // --- Catalog lists used by the product form --------------------------------
    const category = await request(app)
      .post(api('/categories'))
      .set(auth)
      .send({ name: 'Contract Dairy', description: null })
      .expect(201);
    await request(app)
      .post(api('/categories'))
      .set(auth)
      .send({ name: 'Contract Milk', parentId: category.body.data.id, sortOrder: 2 })
      .expect(201);
    const tree = await request(app).get(api('/categories/tree')).set(auth).expect(200);
    const node = tree.body.data.find((n: { id: string }) => n.id === category.body.data.id);
    expect(keys(node)).toEqual(
      expect.arrayContaining(['id', 'name', 'slug', 'isActive', 'sortOrder', 'children']),
    );
    expect(node.children[0].name).toBe('Contract Milk');
    const categories = await request(app)
      .get(api('/categories?limit=100&sortBy=sortOrder&sortOrder=asc'))
      .set(auth)
      .expect(200);
    expect(keys(categories.body.data[0])).toEqual(
      expect.arrayContaining([
        'id',
        'name',
        'description',
        'parentId',
        'parent',
        'sortOrder',
        'isActive',
        'productCount',
        'childCount',
      ]),
    );

    const brand = await request(app)
      .post(api('/brands'))
      .set(auth)
      .send({ name: 'Contract Farms', description: null })
      .expect(201);
    const units = await request(app)
      .get(api('/units?limit=100&sortOrder=asc'))
      .set(auth)
      .expect(200);
    expect(keys(units.body.data[0])).toEqual(
      expect.arrayContaining([
        'id',
        'name',
        'abbreviation',
        'allowDecimal',
        'isActive',
        'productCount',
      ]),
    );
    const taxes = await request(app)
      .get(api('/tax-categories?limit=100&sortOrder=asc'))
      .set(auth)
      .expect(200);
    expect(keys(taxes.body.data[0])).toEqual(
      expect.arrayContaining([
        'id',
        'name',
        'code',
        'rate',
        'description',
        'isDefault',
        'isActive',
        'productCount',
      ]),
    );
    const brands = await request(app)
      .get(api('/brands?limit=100&sortOrder=asc'))
      .set(auth)
      .expect(200);
    expect(keys(brands.body.data[0])).toEqual(
      expect.arrayContaining(['id', 'name', 'description', 'isActive', 'productCount']),
    );

    // --- Create (generated barcode), partial update, prices --------------------
    const pcs =
      units.body.data.find((u: { abbreviation: string }) => u.abbreviation === 'pcs') ??
      units.body.data[0];
    const created = await request(app)
      .post(api('/products'))
      .set(auth)
      .send({
        name: 'Contract Yoghurt 500g',
        generateBarcode: true,
        categoryId: category.body.data.id,
        brandId: brand.body.data.id,
        unitId: pcs.id,
        sellingPrice: '45.00',
        purchasePrice: '30.0000',
        minStockLevel: '5',
        trackExpiry: true,
      })
      .expect(201);
    const product = created.body.data;
    expect(product.barcode).toMatch(/^200\d{10}$/);
    expect(keys(product)).toEqual(
      expect.arrayContaining([
        'id',
        'name',
        'sku',
        'barcode',
        'description',
        'category',
        'brand',
        'unit',
        'taxCategory',
        'purchasePrice',
        'sellingPrice',
        'wholesalePrice',
        'wholesaleMinQty',
        'minStockLevel',
        'reorderQuantity',
        'imageUrl',
        'trackExpiry',
        'trackBatches',
        'isActive',
      ]),
    );

    const updated = await request(app)
      .patch(api(`/products/${product.id}`))
      .set(auth)
      .send({ wholesalePrice: '40.00', wholesaleMinQty: '12' })
      .expect(200);
    expect(updated.body.data).toEqual(
      expect.objectContaining({ wholesalePrice: '40.00', name: 'Contract Yoghurt 500g' }),
    );

    const price = await request(app)
      .post(api(`/products/${product.id}/prices`))
      .set(auth)
      .send({
        priceType: 'SPECIAL',
        price: '39.99',
        branchId: null,
        startsAt: '2026-01-01T00:00:00.000+03:00',
        endsAt: null,
      })
      .expect(201);
    const prices = await request(app)
      .get(api(`/products/${product.id}/prices`))
      .set(auth)
      .expect(200);
    expect(keys(prices.body.data[0])).toEqual(
      expect.arrayContaining([
        'id',
        'priceType',
        'price',
        'minQuantity',
        'branchId',
        'startsAt',
        'endsAt',
        'isActive',
      ]),
    );
    await request(app)
      .delete(api(`/products/${product.id}/prices/${price.body.data.id}`))
      .set(auth)
      .expect(204);

    const list = await request(app)
      .get(api('/products?limit=20&isActive=true&sortBy=name&sortOrder=asc&search=Contract'))
      .set(auth)
      .expect(200);
    expect(list.body.data[0].id).toBe(product.id);

    // --- Archive: a product never used is deleted outright ---------------------
    const removed = await request(app)
      .delete(api(`/products/${product.id}`))
      .set(auth)
      .expect(200);
    expect(removed.body.data).toEqual(
      expect.objectContaining({ mode: expect.stringMatching(/^(soft|hard)$/) }),
    );

    // --- CSV import: check run, row errors, real import ------------------------
    const header = 'sku,name,category,unit,sellingPrice';
    const dry = await request(app)
      .post(api('/products/import?mode=create&dryRun=true&createMissing=true'))
      .set(auth)
      .set('Content-Type', 'text/csv')
      .send(csvLines(header, 'CT-IMP-1,Imported Bread,Contract Bakery,pcs,30.00'))
      .expect(200);
    expect(dry.body.data).toEqual(
      expect.objectContaining({
        dryRun: true,
        totalRows: 1,
        created: 1,
        updated: 0,
        categoriesCreated: ['Contract Bakery'],
        brandsCreated: [],
      }),
    );
    const bad = await request(app)
      .post(api('/products/import?mode=create&dryRun=true&createMissing=false'))
      .set(auth)
      .set('Content-Type', 'text/csv')
      .send(csvLines(header, 'CT-IMP-2,Bad Row,No Such Category,pcs,abc'));
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('IMPORT_VALIDATION_FAILED');
    expect(keys(bad.body.error.details.errors[0])).toEqual(
      expect.arrayContaining(['row', 'message']),
    );
    const real = await request(app)
      .post(api('/products/import?mode=create&dryRun=false&createMissing=true'))
      .set(auth)
      .set('Content-Type', 'text/csv')
      .send(csvLines(header, 'CT-IMP-1,Imported Bread,Contract Bakery,pcs,30.00'))
      .expect(201);
    expect(real.body.data.created).toBe(1);

    const exported = await request(app)
      .get(api('/products/export?format=csv&isActive=true'))
      .set(auth)
      .expect(200);
    expect(exported.headers['content-type']).toMatch(/text\/csv/);
    expect(exported.headers['content-disposition']).toMatch(/filename=/);
    const template = await request(app).get(api('/products/import/template')).set(auth).expect(200);
    expect(template.text.split('\n')[0]).toContain('sellingPrice');

    // --- Catalog edits from the setup page ------------------------------------
    await request(app)
      .patch(api(`/brands/${brand.body.data.id}`))
      .set(auth)
      .send({ isActive: false })
      .expect(200);
    const unused = await request(app)
      .post(api('/brands'))
      .set(auth)
      .send({ name: 'Contract Unused' })
      .expect(201);
    await request(app)
      .delete(api(`/brands/${unused.body.data.id}`))
      .set(auth)
      .expect(204);
  });
});
