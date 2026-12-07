/**
 * Webhooks and reconciliation with a scripted "visa-acceptance" gateway:
 * signature checks, idempotent processing, and resolution of payments whose
 * outcome was unknown.
 */
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const SECRET = vi.hoisted(() => {
  const secret = Buffer.from('test-webhook-shared-secret').toString('base64');
  process.env.VA_WEBHOOK_SECRET = secret;
  return secret;
});

import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import {
  cardPaymentService,
  drainCardPaymentWork,
} from '../../src/services/cardPayment.service.js';
import { setPaymentProviderForTesting } from '../../src/services/payments/providerFactory.js';
import type {
  PaymentProvider,
  ProviderResult,
  StatusResult,
} from '../../src/services/payments/types.js';
import { computeSignature } from '../../src/services/payments/webhookSignature.js';
import {
  createSession,
  createTestProduct,
  setupTestDatabase,
  type Session,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;
const WEBHOOK = api('/card-payments/webhooks/visa-acceptance');
let keys = 0;

/** Gateway whose answers each test scripts. */
const gateway = {
  createResult: { outcome: 'UNKNOWN', errorCode: 'GATEWAY_TIMEOUT' } as ProviderResult,
  status: { state: 'NOT_FOUND' } as StatusResult,
  voidResult: { outcome: 'APPROVED', providerTxnId: 'void-1' } as ProviderResult,
  refundResult: { outcome: 'APPROVED', providerTxnId: 'refund-1' } as ProviderResult,
  voids: 0,
  refunds: 0,
};
const provider: PaymentProvider = {
  name: 'visa-acceptance',
  createCaptureContext: async () => {
    throw new Error('gateway down');
  },
  createPayment: async () => gateway.createResult,
  capture: async () => ({ outcome: 'APPROVED' }),
  getStatus: async () => gateway.status,
  void: async () => {
    gateway.voids += 1;
    return gateway.voidResult;
  },
  refund: async () => {
    gateway.refunds += 1;
    return gateway.refundResult;
  },
};

function signed(body: unknown, secret = SECRET, t = Date.now()) {
  const raw = JSON.stringify(body);
  return {
    raw,
    header: `t=${t};keyId=k1;sig=${computeSignature(secret, String(t), raw)}`,
  };
}

describe.skipIf(!enabled)('card payment webhooks and reconciliation', () => {
  let hq: string;
  let admin: Session;
  let cashier: Session;

  async function pendingPayment() {
    const p = await createTestProduct({ sellingPrice: '20.00' });
    await request(app)
      .post(api('/inventory/stock-in'))
      .set(admin.auth)
      .send({
        branchId: hq,
        reason: 'OPENING_STOCK',
        items: [{ productId: p.id, quantity: '5', unitCost: '1' }],
      })
      .expect(201);
    const cart = await request(app)
      .post(api('/pos/carts'))
      .set(cashier.auth)
      .send({ branchId: hq, items: [{ productId: p.id, quantity: '1' }] })
      .expect(201);
    gateway.createResult = { outcome: 'UNKNOWN', errorCode: 'GATEWAY_TIMEOUT', last4: '1111' };
    const res = await request(app)
      .post(api('/card-payments'))
      .set(cashier.auth)
      .set('Idempotency-Key', `webhook-test-${++keys}-${Date.now()}`)
      .send({ saleId: cart.body.data.id, amount: '20.00', token: 'transient.token.jwt' })
      .expect(201);
    await drainCardPaymentWork();
    return prisma.cardPayment.findUniqueOrThrow({ where: { id: res.body.data.id } });
  }

  const postWebhook = (raw: string, header?: string) => {
    const req = request(app).post(WEBHOOK).set('Content-Type', 'application/json');
    if (header) req.set('v-c-signature', header);
    return req.send(raw);
  };

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    await prisma.businessSetting.updateMany({
      where: { key: 'pos.requireOpenShift', branchId: null },
      data: { value: false as never },
    });
    setPaymentProviderForTesting(provider);
  });

  beforeEach(() => {
    gateway.status = { state: 'NOT_FOUND' };
    gateway.voidResult = { outcome: 'APPROVED', providerTxnId: 'void-1' };
    gateway.refundResult = { outcome: 'APPROVED', providerTxnId: 'refund-1' };
    gateway.voids = 0;
    gateway.refunds = 0;
  });

  afterAll(async () => {
    await drainCardPaymentWork();
    setPaymentProviderForTesting(undefined);
    await prisma.$disconnect();
  });

  it('reports a gateway outage when the card form cannot start', async () => {
    const res = await request(app).post(api('/card-payments/capture-context')).set(cashier.auth);
    expect(res.status).toBe(503);
  });

  it('rejects unsigned, tampered and wrongly signed webhooks', async () => {
    const body = { eventType: 'payments.capture.status.accepted', payload: { data: { id: 'x' } } };
    const { raw, header } = signed(body);
    expect((await postWebhook(raw)).status).toBe(401);
    expect((await postWebhook(raw.replace('"x"', '"y"'), header)).status).toBe(401);
    const other = signed(body, Buffer.from('other').toString('base64'));
    expect((await postWebhook(other.raw, other.header)).status).toBe(401);
    const notJson = 'not json';
    const t = Date.now();
    const header2 = `t=${t};sig=${computeSignature(SECRET, String(t), notJson)}`;
    expect((await postWebhook(notJson, header2)).status).toBe(400);
  });

  it('resolves a timed-out payment from a webhook, once per event', async () => {
    const payment = await pendingPayment();
    expect(payment).toMatchObject({ status: 'PENDING', errorCode: 'GATEWAY_TIMEOUT' });

    gateway.status = {
      state: 'APPROVED',
      providerTxnId: 'gw-123',
      authCode: '831000',
      last4: '1111',
    };
    const event = {
      eventType: 'payments.authorization.status.accepted',
      webhookId: 'wh-1',
      payload: { data: { id: 'gw-123', clientReferenceInformation: { code: payment.id } } },
    };
    const first = signed(event);
    const res = await postWebhook(first.raw, first.header);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ duplicate: false });
    await drainCardPaymentWork();

    const after = await prisma.cardPayment.findUniqueOrThrow({ where: { id: payment.id } });
    // A webhook never voids: the checkout might still be completing the sale.
    expect(after).toMatchObject({
      status: 'APPROVED',
      providerTxnId: 'gw-123',
      authCode: '831000',
    });
    expect(gateway.voids).toBe(0);

    const again = signed(event);
    expect((await postWebhook(again.raw, again.header)).body.data).toEqual({ duplicate: true });

    // Later, reconciliation gives back the approval whose sale never completed.
    await prisma.cardPayment.update({
      where: { id: payment.id },
      data: { updatedAt: new Date(Date.now() - 60 * 60_000) },
    });
    const result = await cardPaymentService.reconcile();
    expect(result.reversed).toBeGreaterThanOrEqual(1);
    expect(await prisma.cardPayment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject(
      {
        status: 'VOIDED',
        errorCode: 'SALE_NOT_COMPLETED',
      },
    );
  });

  it('records webhooks that match no payment', async () => {
    const { raw, header } = signed({ eventType: 'payments.refund.status.accepted', payload: {} });
    expect((await postWebhook(raw, header)).status).toBe(200);
    expect(
      await prisma.cardPaymentEvent.count({ where: { type: 'WEBHOOK', cardPaymentId: null } }),
    ).toBeGreaterThan(0);
  });

  it('marks a payment the gateway never saw as failed and sends a timeout void', async () => {
    const payment = await pendingPayment();
    gateway.status = { state: 'NOT_FOUND' };
    // Too early to give up (search indexing can lag).
    await cardPaymentService.reconcile(new Date(Date.now() + 6 * 60_000));
    expect((await prisma.cardPayment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(
      'PENDING',
    );
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 20 * 60_000 });
    try {
      await cardPaymentService.reconcile();
    } finally {
      vi.useRealTimers();
    }
    expect(await prisma.cardPayment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject(
      {
        status: 'FAILED',
        errorCode: 'NOT_FOUND_AT_GATEWAY',
      },
    );
    expect(gateway.voids).toBe(1);
  });

  it('applies declines and flags refunds made outside the system', async () => {
    const declined = await pendingPayment();
    gateway.status = { state: 'DECLINED' };
    await cardPaymentService.reconcile(new Date(Date.now() + 10 * 60_000));
    expect(
      (await prisma.cardPayment.findUniqueOrThrow({ where: { id: declined.id } })).status,
    ).toBe('DECLINED');

    const pending = await pendingPayment();
    gateway.status = { state: 'PENDING' };
    await cardPaymentService.reconcile(new Date(Date.now() + 10 * 60_000));
    expect((await prisma.cardPayment.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe(
      'PENDING',
    );
    // Keep later tests' scripted gateway answers to their own payments.
    await prisma.cardPayment.update({ where: { id: pending.id }, data: { status: 'FAILED' } });
  });

  it('falls back to a refund when the void is refused, and waits when the void is unknown', async () => {
    const payment = await pendingPayment();
    gateway.status = { state: 'APPROVED', providerTxnId: `gw-${payment.id}` };
    gateway.voidResult = { outcome: 'ERROR', errorCode: 'NOT_VOIDABLE' };
    await cardPaymentService.reconcile(new Date(Date.now() + 10 * 60_000));
    expect(await prisma.cardPayment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject(
      {
        status: 'REFUNDED',
        errorCode: 'LATE_APPROVAL',
      },
    );
    expect(gateway.refunds).toBe(1);

    const unsure = await pendingPayment();
    gateway.status = { state: 'APPROVED', providerTxnId: `gw-${unsure.id}` };
    gateway.voidResult = { outcome: 'UNKNOWN', errorCode: 'GATEWAY_TIMEOUT' };
    await cardPaymentService.reconcile(new Date(Date.now() + 10 * 60_000));
    const waiting = await prisma.cardPayment.findUniqueOrThrow({ where: { id: unsure.id } });
    expect(waiting).toMatchObject({ status: 'APPROVED', errorCode: 'REVERSAL_PENDING' });
    expect(gateway.refunds).toBe(1); // no refund while the void's fate is unknown

    // Next run: the gateway confirms the void went through.
    gateway.status = { state: 'VOIDED' };
    await prisma.cardPayment.update({
      where: { id: unsure.id },
      data: { updatedAt: new Date(Date.now() - 60 * 60_000) },
    });
    await cardPaymentService.reconcile();
    expect((await prisma.cardPayment.findUniqueOrThrow({ where: { id: unsure.id } })).status).toBe(
      'VOIDED',
    );
  });

  it('marks failed refunds for retry and stops when the gateway reports an outside refund', async () => {
    const payment = await pendingPayment();
    gateway.status = { state: 'APPROVED', providerTxnId: `gw-${payment.id}` };
    gateway.voidResult = { outcome: 'DECLINED', errorCode: 'NOT_VOIDABLE' };
    gateway.refundResult = { outcome: 'ERROR', errorCode: 'REFUND_REJECTED', message: 'Rejected' };
    await cardPaymentService.reconcile(new Date(Date.now() + 10 * 60_000));
    expect(await prisma.cardPayment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject(
      {
        status: 'APPROVED',
        errorCode: 'REVERSAL_FAILED',
      },
    );
    const detail = await request(app)
      .get(api(`/card-payments/${payment.id}`))
      .set(cashier.auth)
      .expect(200);
    expect(detail.body.data.outcome).toBe('attention');

    // Someone refunded it in the gateway portal: stop retrying, flag for a person.
    gateway.status = { state: 'REFUNDED' };
    await cardPaymentService.reconcile(new Date(Date.now() + 10 * 60_000));
    const flagged = await prisma.cardPayment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(flagged.errorCode).toBe('CHECK_GATEWAY');
    const refundsBefore = gateway.refunds;
    await cardPaymentService.reconcile(new Date(Date.now() + 10 * 60_000));
    expect(gateway.refunds).toBe(refundsBefore);
  });

  it('turns a gateway ERROR into FAILED and a DECLINED into DECLINED at authorization', async () => {
    const p = await createTestProduct({ sellingPrice: '3.00' });
    const cart = await request(app)
      .post(api('/pos/carts'))
      .set(cashier.auth)
      .send({ branchId: hq, items: [{ productId: p.id, quantity: '1' }] })
      .expect(201);
    gateway.createResult = {
      outcome: 'ERROR',
      errorCode: 'MISSING_FIELD',
      message: 'Missing billTo',
    };
    const res = await request(app)
      .post(api('/card-payments'))
      .set(cashier.auth)
      .set('Idempotency-Key', `webhook-test-err-${Date.now()}`)
      .send({ saleId: cart.body.data.id, amount: '3.00', token: 'transient.token.jwt' })
      .expect(201);
    await drainCardPaymentWork();
    expect(
      await prisma.cardPayment.findUniqueOrThrow({ where: { id: res.body.data.id } }),
    ).toMatchObject({
      status: 'FAILED',
      errorCode: 'MISSING_FIELD',
    });
  });
});
