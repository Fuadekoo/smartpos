/**
 * Card payments end to end against the database, using the mock gateway:
 * order → PENDING → APPROVED/DECLINED → sale completed through the normal
 * checkout, plus idempotency, reconciliation and reversals.
 */
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import {
  cardPaymentService,
  drainCardPaymentWork,
} from '../../src/services/cardPayment.service.js';
import { MockProvider } from '../../src/services/payments/mock.provider.js';
import { setPaymentProviderForTesting } from '../../src/services/payments/providerFactory.js';
import {
  createSession,
  createTestProduct,
  setupTestDatabase,
  type Session,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;
let keyCounter = 0;
const newKey = () => `card-test-${Date.now()}-${++keyCounter}`;
const token = (scenario: string, last4 = '4242') => `mock:${scenario}:${last4}:VISA`;

describe.skipIf(!enabled)('card payments (mock gateway)', () => {
  let hq: string;
  let admin: Session;
  let manager: Session;
  let cashier: Session;

  async function productWithStock(price: string, stock: string) {
    const p = await createTestProduct({ sellingPrice: price });
    if (Number(stock) > 0) {
      await request(app)
        .post(api('/inventory/stock-in'))
        .set(admin.auth)
        .send({
          branchId: hq,
          reason: 'OPENING_STOCK',
          items: [{ productId: p.id, quantity: stock, unitCost: '1' }],
        })
        .expect(201);
    }
    return p;
  }

  async function cart(productId: string, quantity = '1') {
    const res = await request(app)
      .post(api('/pos/carts'))
      .set(cashier.auth)
      .send({ branchId: hq, items: [{ productId, quantity }] })
      .expect(201);
    return res.body.data as { id: string; totals: { grandTotal: string } };
  }

  const pay = (body: Record<string, unknown>, key = newKey(), session = cashier) =>
    request(app)
      .post(api('/card-payments'))
      .set(session.auth)
      .set('Idempotency-Key', key)
      .send(body);

  const poll = async (id: string, session = cashier) => {
    await drainCardPaymentWork();
    return (
      await request(app)
        .get(api(`/card-payments/${id}`))
        .set(session.auth)
        .expect(200)
    ).body.data;
  };

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    await prisma.businessSetting.updateMany({
      where: { key: 'pos.requireOpenShift', branchId: null },
      data: { value: false as never },
    });
    setPaymentProviderForTesting(new MockProvider({ latencyMs: 0 }));
  });

  afterEach(async () => {
    await drainCardPaymentWork();
  });

  afterAll(async () => {
    setPaymentProviderForTesting(undefined);
    await prisma.$disconnect();
  });

  it('exposes the card settings for the UI (sandbox = test mode)', async () => {
    const res = await request(app).get(api('/card-payments/config')).set(cashier.auth).expect(200);
    expect(res.body.data).toMatchObject({
      enabled: true,
      provider: 'mock',
      environment: 'sandbox',
      testMode: true,
      currency: 'ETB',
    });
    const ctx = await request(app)
      .post(api('/card-payments/capture-context'))
      .set(cashier.auth)
      .expect(200);
    expect(ctx.body.data).toEqual({ provider: 'mock' });
  });

  it('approves, completes the sale through the normal checkout and links the CARD tender', async () => {
    const p = await productWithStock('25.00', '5');
    const order = await cart(p.id, '2');
    const res = await pay({ saleId: order.id, amount: '50.00', token: token('approved') });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'PENDING', outcome: 'processing' });

    const payment = await poll(res.body.data.id);
    expect(payment).toMatchObject({
      status: 'APPROVED',
      outcome: 'paid',
      saleStatus: 'COMPLETED',
      maskedPan: '•••• 4242',
      last4: '4242',
      cardBrand: 'VISA',
      environment: 'SANDBOX',
      provider: 'mock',
    });
    expect(payment.invoiceNumber).toMatch(/^INV-/);
    expect(payment.events.map((e: { type: string }) => e.type)).toEqual([
      'CREATED',
      'STATUS_CHANGED',
    ]);

    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true },
    });
    expect(sale).toMatchObject({ status: 'COMPLETED', paymentStatus: 'PAID' });
    expect(sale.payments).toHaveLength(1);
    expect(sale.payments[0]).toMatchObject({
      method: 'CARD',
      cardPaymentId: payment.id,
      reference: payment.providerTxnId,
      provider: 'mock',
    });
    const stock = await prisma.inventory.findUniqueOrThrow({
      where: { branchId_productId: { branchId: hq, productId: p.id } },
    });
    expect(stock.quantity.toString()).toBe('3');
  });

  it('returns the same payment for a repeated Idempotency-Key and requires one', async () => {
    const p = await productWithStock('10.00', '5');
    const order = await cart(p.id);
    const key = newKey();
    const first = await pay({ saleId: order.id, amount: '10.00', token: token('approved') }, key);
    const again = await pay({ saleId: order.id, amount: '10.00', token: token('approved') }, key);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await prisma.cardPayment.count({ where: { saleId: order.id } })).toBe(1);

    await request(app)
      .post(api('/card-payments'))
      .set(cashier.auth)
      .send({ saleId: order.id, amount: '10.00', token: token('approved') })
      .expect(400);
  });

  it('records a decline, keeps the order open, and lets the cashier retry', async () => {
    const p = await productWithStock('12.00', '5');
    const order = await cart(p.id);
    const declined = await poll(
      (await pay({ saleId: order.id, amount: '12.00', token: token('insufficient_funds') })).body
        .data.id,
    );
    expect(declined).toMatchObject({
      status: 'DECLINED',
      outcome: 'declined',
      errorCode: 'INSUFFICIENT_FUND',
      saleStatus: 'HELD',
    });

    const retry = await poll(
      (await pay({ saleId: order.id, amount: '12.00', token: token('approved', '1111') })).body.data
        .id,
    );
    expect(retry).toMatchObject({ status: 'APPROVED', outcome: 'paid', last4: '1111' });
  });

  it('splits with cash and validates the split before charging', async () => {
    const p = await productWithStock('30.00', '5');
    const order = await cart(p.id);
    const over = await pay({ saleId: order.id, amount: '31.00', token: token('approved') });
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('OVERPAYMENT');
    const twoCards = await pay({
      saleId: order.id,
      amount: '10.00',
      token: token('approved'),
      otherTenders: [{ method: 'CARD', amount: '20.00' }],
    });
    expect(twoCards.body.error.code).toBe('ONE_CARD_PAYMENT');
    expect(await prisma.cardPayment.count({ where: { saleId: order.id } })).toBe(0);

    const payment = await poll(
      (
        await pay({
          saleId: order.id,
          amount: '20.00',
          token: token('approved'),
          otherTenders: [{ method: 'CASH', amount: '50.00' }],
        })
      ).body.data.id,
    );
    expect(payment.outcome).toBe('paid');
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: order.id } });
    expect(sale.changeDue.toFixed(2)).toBe('40.00');
  });

  it('voids the charge when the sale cannot complete (no stock)', async () => {
    const p = await productWithStock('9.00', '0');
    const order = await cart(p.id);
    const payment = await poll(
      (await pay({ saleId: order.id, amount: '9.00', token: token('approved') })).body.data.id,
    );
    expect(payment).toMatchObject({
      status: 'VOIDED',
      outcome: 'voided',
      errorCode: 'INSUFFICIENT_STOCK',
      saleStatus: 'HELD',
    });
    expect(payment.events.map((e: { type: string }) => e.type)).toContain('SALE_COMPLETION_FAILED');
  });

  it('blocks a second payment while one is pending, then reconciles the timeout', async () => {
    const p = await productWithStock('15.00', '5');
    const order = await cart(p.id);
    const pending = await poll(
      (await pay({ saleId: order.id, amount: '15.00', token: token('timeout') })).body.data.id,
    );
    expect(pending).toMatchObject({
      status: 'PENDING',
      outcome: 'processing',
      errorCode: 'GATEWAY_TIMEOUT',
    });

    const second = await pay({ saleId: order.id, amount: '15.00', token: token('approved') });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('CARD_PAYMENT_IN_PROGRESS');
    // The cart cannot be thrown away while its card outcome is unknown.
    await request(app)
      .delete(api(`/pos/carts/${order.id}`))
      .set(cashier.auth)
      .expect(409);

    // Not stale yet: untouched.
    expect((await cardPaymentService.reconcile()).checked).toBe(0);
    // Ten minutes later the gateway reports the approval; nobody waits at the
    // till any more, so the charge is given back.
    await cardPaymentService.reconcile(new Date(Date.now() + 10 * 60_000));
    const after = await poll(pending.id);
    expect(after).toMatchObject({ status: 'VOIDED', errorCode: 'LATE_APPROVAL' });
  });

  it('voids automatically when the sale is cancelled; manual void needs a non-active sale', async () => {
    const p = await productWithStock('40.00', '5');
    const order = await cart(p.id);
    const payment = await poll(
      (await pay({ saleId: order.id, amount: '40.00', token: token('approved') })).body.data.id,
    );
    await request(app)
      .post(api(`/card-payments/${payment.id}/void`))
      .set(cashier.auth)
      .send({ reason: 'Customer changed mind' })
      .expect(403);
    const early = await request(app)
      .post(api(`/card-payments/${payment.id}/void`))
      .set(manager.auth)
      .send({ reason: 'Customer changed mind' });
    expect(early.body.error.code).toBe('CANCEL_SALE_FIRST');

    await request(app)
      .post(api(`/sales/${order.id}/cancel`))
      .set(manager.auth)
      .send({ reason: 'Customer changed mind' })
      .expect(200);
    expect(await poll(payment.id, manager)).toMatchObject({
      status: 'VOIDED',
      saleStatus: 'CANCELLED',
    });
  });

  it('refunds the card share of a return', async () => {
    const p = await productWithStock('10.00', '5');
    const order = await cart(p.id, '3');
    const payment = await poll(
      (await pay({ saleId: order.id, amount: '30.00', token: token('approved') })).body.data.id,
    );
    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true },
    });
    await request(app)
      .post(api('/sale-returns'))
      .set(manager.auth)
      .send({
        saleId: order.id,
        reason: 'Damaged',
        refundMethod: 'CARD',
        items: [{ saleItemId: sale.items[0]!.id, quantity: '1' }],
      })
      .expect(201);
    const after = await poll(payment.id, manager);
    expect(after).toMatchObject({ status: 'PARTIALLY_REFUNDED', refundedAmount: '10.00' });

    // Nothing more is owed on the card: a manual refund is refused.
    const extra = await request(app)
      .post(api(`/card-payments/${payment.id}/refund`))
      .set(manager.auth)
      .send({ reason: 'Goodwill' });
    expect(extra.body.error.code).toBe('RETURN_ITEMS_FIRST');

    const audit = await prisma.cardPaymentEvent.findMany({ where: { cardPaymentId: payment.id } });
    expect(audit.some((e) => e.toStatus === 'PARTIALLY_REFUNDED')).toBe(true);
  });

  it('cancels (not deletes) a discarded cart that has card attempts', async () => {
    const p = await productWithStock('5.00', '5');
    const order = await cart(p.id);
    await poll(
      (await pay({ saleId: order.id, amount: '5.00', token: token('declined') })).body.data.id,
    );
    await request(app)
      .delete(api(`/pos/carts/${order.id}`))
      .set(cashier.auth)
      .expect(204);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'CANCELLED',
    );
  });

  it('lists payments and hides the webhook unless the real gateway is configured', async () => {
    const list = await request(app).get(api('/card-payments')).set(admin.auth).expect(200);
    expect(list.body.data.length).toBeGreaterThan(5);
    expect(list.body.data[0]).not.toHaveProperty('token');
    await request(app)
      .post(api('/card-payments/webhooks/visa-acceptance'))
      .set('Content-Type', 'application/json')
      .send('{}')
      .expect(404);
  });

  it('refuses to run against a database holding the other environment’s payments', async () => {
    await expect(cardPaymentService.assertDatabaseEnvironment()).resolves.toBeUndefined();
    const any = await prisma.cardPayment.findFirstOrThrow();
    await prisma.cardPayment.update({ where: { id: any.id }, data: { environment: 'PRODUCTION' } });
    await expect(cardPaymentService.assertDatabaseEnvironment()).rejects.toThrow(
      /separate databases/,
    );
    await prisma.cardPayment.update({ where: { id: any.id }, data: { environment: 'SANDBOX' } });
  });
});
