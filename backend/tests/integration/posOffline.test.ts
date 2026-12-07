/**
 * Offline selling: the pack a till downloads (GET /pos/offline-pack) and the
 * sync contract — a sale rung up offline is sent to POST /pos/checkout with its
 * Idempotency-Key, possibly more than once, and is recorded exactly once.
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

describe.skipIf(!enabled)('offline selling', () => {
  let hq: string;
  let other: string;
  let admin: Session;
  let cashier: Session;
  let productId: string;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    other = (await prisma.branch.create({ data: { code: 'OFF2', name: 'Other branch' } })).id;
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });

    const product = await createTestProduct({ sellingPrice: '4.00' });
    productId = product.id;
    await request(app)
      .post(api('/inventory/stock-in'))
      .set(admin.auth)
      .send({
        branchId: hq,
        reason: 'OPENING_STOCK',
        items: [{ productId, quantity: '10', unitCost: '2.50' }],
      })
      .expect(201);
    await prisma.productPrice.createMany({
      data: [
        { productId, priceType: 'MEMBER', price: '3.50', branchId: hq },
        { productId, priceType: 'SPECIAL', price: '1.00', branchId: other },
        {
          productId,
          priceType: 'SPECIAL',
          price: '2.00',
          endsAt: new Date(Date.now() - 60_000),
        },
        { productId, priceType: 'SPECIAL', price: '2.50', isActive: false },
      ],
    });
    await prisma.customer.createMany({
      data: [
        { code: 'OFF-C1', name: 'Member Customer', loyaltyCardNo: 'LC-1', creditLimit: '100' },
        { code: 'OFF-C2', name: 'Inactive Customer', isActive: false },
      ],
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('gives a cashier the catalog, live price rules, customers and settings for their branch', async () => {
    const res = await request(app)
      .get(api(`/pos/offline-pack?branchId=${hq}`))
      .set(cashier.auth)
      .expect(200);
    const pack = res.body.data;

    expect(pack.branch).toMatchObject({ id: hq });
    expect(pack.settings).toMatchObject({
      pricesIncludeTax: expect.any(Boolean),
      requireOpenShift: expect.any(Boolean),
      currency: { code: expect.any(String), symbol: expect.any(String) },
    });
    expect(pack.receipt.business.name).toEqual(expect.any(String));

    const product = pack.products.find((p: { id: string }) => p.id === productId);
    expect(product).toMatchObject({ sellingPrice: '4.00', stock: '10', isActive: true });
    expect(product.unit).toMatchObject({ allowDecimal: false });

    // Only rules that can still apply in this branch.
    const rules = pack.priceRules.filter((r: { productId: string }) => r.productId === productId);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ priceType: 'MEMBER', price: '3.50', branchId: hq });

    const names = pack.customers.map((c: { name: string }) => c.name);
    expect(names).toContain('Member Customer');
    expect(names).not.toContain('Inactive Customer');
    expect(pack.customers.find((c: { code: string }) => c.code === 'OFF-C1')).toMatchObject({
      isMember: true,
      availableCredit: '100.00',
    });
  });

  it("refuses a branch the cashier can't use and users who can't sell", async () => {
    await request(app)
      .get(api(`/pos/offline-pack?branchId=${other}`))
      .set(cashier.auth)
      .expect(403);
    const accountant = await createSession(app, { role: 'ACCOUNTANT', branchIds: [hq] });
    await request(app)
      .get(api(`/pos/offline-pack?branchId=${hq}`))
      .set(accountant.auth)
      .expect(403);
    await request(app).get(api('/pos/offline-pack')).expect(401);
  });

  it('records a synced offline sale once, however many times it is sent', async () => {
    const register = await request(app)
      .post(api('/cash-registers'))
      .set(admin.auth)
      .send({ branchId: hq, code: 'OFF-TILL', name: 'Offline till' })
      .expect(201);
    await request(app)
      .post(api('/cash-shifts/open'))
      .set(cashier.auth)
      .send({ cashRegisterId: register.body.data.id, openingBalance: '0.00' })
      .expect(201);

    const key = '0b6c7c55-1f1e-4b8e-9d55-2d1c0a1e0f01';
    const body = {
      branchId: hq,
      items: [{ productId, quantity: '2' }],
      payments: [{ method: 'CASH', amount: '10.00' }],
      note: 'Offline sale OFF-TEST-0001',
    };
    const first = await request(app)
      .post(api('/pos/checkout'))
      .set(cashier.auth)
      .set('Idempotency-Key', key)
      .send(body)
      .expect(201);
    // The till lost the response (connection dropped) and sends it again.
    const again = await request(app)
      .post(api('/pos/checkout'))
      .set(cashier.auth)
      .set('Idempotency-Key', key)
      .send(body);
    expect(again.status).toBeLessThan(300);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(first.body.data.totals.grandTotal).toBe('8.00');
    expect(await prisma.sale.count({ where: { idempotencyKey: key } })).toBe(1);
    const inventory = await prisma.inventory.findFirstOrThrow({
      where: { branchId: hq, productId },
    });
    expect(inventory.quantity.toString()).toBe('8');
  });
});
