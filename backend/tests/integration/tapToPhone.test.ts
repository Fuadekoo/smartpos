/**
 * Tap to phone end to end against the database: the web POS asks for a card
 * payment (POST /orders/:id/pay-card), a phone claims it, charges the card and
 * reports the result; the sale completes through the normal checkout under the
 * web cashier. Covers idempotency, one phone per payment, expiry, late results,
 * reversals flagged for a person, and the supervisor's "Mark as checked".
 */
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { cardPaymentService } from '../../src/services/cardPayment.service.js';
import {
  setPaymentProviderForTesting,
  setTapToPhoneCredentialsForTesting,
  setTapToPhoneModeForTesting,
} from '../../src/services/payments/providerFactory.js';
import { createSession, createTestProduct, setupTestDatabase } from '../helpers/db.js';

type Session = Awaited<ReturnType<typeof createSession>>;

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;
let keyCounter = 0;
const newKey = () => `tap-test-${Date.now()}-${++keyCounter}`;
const PHONE_A = 'phone-aaaa-0001';
const PHONE_B = 'phone-bbbb-0002';
let txnCounter = 0;
const txn = () => `TAP-${Date.now().toString(36)}-${++txnCounter}`;

describe.skipIf(!enabled)('tap to phone payments', () => {
  let hq: string;
  let admin: Session;
  let manager: Session;
  let cashier: Session;
  let phoneUser: Session;
  let otherPhoneUser: Session;

  async function productWithStock(price: string, stock = '20') {
    const p = await createTestProduct({ sellingPrice: price });
    await request(app)
      .post(api('/inventory/stock-in'))
      .set(admin.auth)
      .send({
        branchId: hq,
        reason: 'OPENING_STOCK',
        items: [{ productId: p.id, quantity: stock, unitCost: '1' }],
      })
      .expect(201);
    return p;
  }

  async function cart(price = '12.50', quantity = '2') {
    const p = await productWithStock(price);
    const res = await request(app)
      .post(api('/pos/carts'))
      .set(cashier.auth)
      .send({ branchId: hq, items: [{ productId: p.id, quantity }] })
      .expect(201);
    return res.body.data as { id: string; totals: { grandTotal: string } };
  }

  const payCard = (orderId: string, body: Record<string, unknown> = {}, key = newKey()) =>
    request(app)
      .post(api(`/orders/${orderId}/pay-card`))
      .set(cashier.auth)
      .set('Idempotency-Key', key)
      .send(body);

  const claim = (id: string, deviceId = PHONE_A, session = phoneUser) =>
    request(app)
      .post(api(`/payments/${id}/claim`))
      .set(session.auth)
      .send({ deviceId });

  const report = (
    id: string,
    body: Record<string, unknown>,
    deviceId = PHONE_A,
    session = phoneUser,
  ) =>
    request(app)
      .post(api(`/payments/${id}/result`))
      .set(session.auth)
      .send({ deviceId, ...body });

  const status = async (id: string, session = cashier) =>
    (
      await request(app)
        .get(api(`/payments/${id}`))
        .set(session.auth)
        .expect(200)
    ).body.data;

  /** A tap payment created and claimed by phone A. */
  async function claimed(price = '12.50', quantity = '2') {
    const order = await cart(price, quantity);
    const res = await payCard(order.id).expect(201);
    await claim(res.body.data.paymentId).expect(200);
    return { order, id: res.body.data.paymentId as string };
  }

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    phoneUser = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    otherPhoneUser = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    await prisma.businessSetting.updateMany({
      where: { key: 'pos.requireOpenShift', branchId: null },
      data: { value: false as never },
    });
    // Only terminals paired in Settings → Terminals may take payments.
    for (const [deviceId, session] of [
      [PHONE_A, phoneUser],
      [PHONE_B, otherPhoneUser],
    ] as const) {
      const code = await request(app)
        .post(api('/devices/pairing-codes'))
        .set(admin.auth)
        .send({ name: deviceId, branchId: hq })
        .expect(201);
      await request(app)
        .post(api('/devices/pair'))
        .set(session.auth)
        .send({ code: code.body.data.code, deviceId })
        .expect(201);
    }
    // Tap to phone works without the web card gateway.
    setPaymentProviderForTesting(null);
    setTapToPhoneModeForTesting('mock');
  });

  afterEach(() => {
    setTapToPhoneModeForTesting('mock');
    setTapToPhoneCredentialsForTesting(undefined);
  });

  afterAll(async () => {
    setPaymentProviderForTesting(undefined);
    setTapToPhoneModeForTesting(undefined);
    await prisma.$disconnect();
  });

  describe('terminals', () => {
    it('refuses a phone that is not paired', async () => {
      const res = await request(app)
        .get(api('/payments/device-config?deviceId=phone-unknown-9'))
        .set(phoneUser.auth)
        .expect(403);
      expect(res.body.error.code).toBe('DEVICE_NOT_PAIRED');
      const pending = await request(app)
        .get(api('/payments/pending?deviceId=phone-unknown-9'))
        .set(phoneUser.auth)
        .expect(403);
      expect(pending.body.error.code).toBe('DEVICE_NOT_PAIRED');
    });

    it('a turned-off terminal cannot claim, but can still report a payment it took', async () => {
      const { id } = await claimed();
      const device = await prisma.paymentDevice.findUniqueOrThrow({ where: { deviceId: PHONE_A } });
      await request(app)
        .patch(api(`/devices/${device.id}`))
        .set(admin.auth)
        .send({ isActive: false })
        .expect(200);
      try {
        const order = await cart();
        const other = await payCard(order.id).expect(201);
        const refused = await claim(other.body.data.paymentId).expect(403);
        expect(refused.body.error.code).toBe('DEVICE_DISABLED');
        // Money may have moved on the first one: its result is still accepted.
        await report(id, { result: 'APPROVED', transactionId: txn(), last4: '4242' }).expect(200);
        expect((await status(id)).status).toBe('APPROVED');
      } finally {
        await request(app)
          .patch(api(`/devices/${device.id}`))
          .set(admin.auth)
          .send({ isActive: true })
          .expect(200);
      }
      // Two carts and a full checkout: slow when the whole suite runs at once.
    }, 20_000);
  });

  describe('device settings', () => {
    it('refuses everything while tap to phone is disabled', async () => {
      setTapToPhoneModeForTesting('disabled');
      const res = await request(app)
        .get(api(`/payments/device-config?deviceId=${PHONE_A}`))
        .set(phoneUser.auth)
        .expect(422);
      expect(res.body.error.code).toBe('TAP_TO_PHONE_DISABLED');
      const order = await cart();
      expect((await payCard(order.id)).body.error.code).toBe('TAP_TO_PHONE_DISABLED');
    });

    it('mock mode: test mode, no keys', async () => {
      const res = await request(app)
        .get(api(`/payments/device-config?deviceId=${PHONE_A}`))
        .set(phoneUser.auth)
        .expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.data).toMatchObject({
        mode: 'mock',
        testMode: true,
        providerMode: 'TEST',
        merchantId: null,
        merchantSecret: null,
        currency: 'USD',
      });
    });

    it('sdk mode: gives a seller the SDK credentials and audits it (never the secret)', async () => {
      setTapToPhoneModeForTesting('sdk');
      setTapToPhoneCredentialsForTesting({
        merchantId: 'merchant-1',
        merchantSecret: 'shh-secret',
      });
      const res = await request(app)
        .get(api(`/payments/device-config?deviceId=${PHONE_A}`))
        .set(phoneUser.auth)
        .expect(200);
      expect(res.body.data).toMatchObject({
        mode: 'sdk',
        merchantId: 'merchant-1',
        merchantSecret: 'shh-secret',
      });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'TAP_TO_PHONE_KEY_ISSUED', userId: phoneUser.user.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(JSON.stringify(audit)).not.toContain('shh-secret');
      expect(audit.metadata).toMatchObject({ deviceId: PHONE_A });

      const accountant = await createSession(app, { role: 'ACCOUNTANT', branchIds: [hq] });
      await request(app)
        .get(api(`/payments/device-config?deviceId=${PHONE_A}`))
        .set(accountant.auth)
        .expect(403);
      await request(app)
        .get(api(`/payments/device-config?deviceId=${PHONE_A}`))
        .expect(401);
    });
  });

  describe('requesting a payment (web POS)', () => {
    it('needs an Idempotency-Key and replays a repeat', async () => {
      const order = await cart();
      await request(app)
        .post(api(`/orders/${order.id}/pay-card`))
        .set(cashier.auth)
        .send({})
        .expect(400);

      const key = newKey();
      const first = await payCard(order.id, {}, key).expect(201);
      expect(first.headers['idempotent-replayed']).toBe('false');
      // Server-side amount: the whole order.
      expect(first.body.data).toMatchObject({
        status: 'PENDING',
        outcome: 'processing',
        provider: 'tap-to-phone',
        amount: order.totals.grandTotal,
        currency: 'USD',
      });
      expect(first.body.data.paymentId).toBe(first.body.data.id);

      const again = await payCard(order.id, {}, key).expect(200);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body.data.id).toBe(first.body.data.id);
      expect(await prisma.cardPayment.count({ where: { saleId: order.id } })).toBe(1);

      // A second request for the same order (new key) while one is waiting.
      const second = await payCard(order.id).expect(409);
      expect(second.body.error.code).toBe('CARD_PAYMENT_IN_PROGRESS');
    });

    it('checks the amount against the order and splits with cash', async () => {
      const order = await cart('10.00', '3'); // 30.00
      const tooMuch = await payCard(order.id, { amount: '31.00' }).expect(422);
      expect(tooMuch.body.error.code).toBe('OVERPAYMENT');

      const split = await payCard(order.id, {
        otherTenders: [{ method: 'CASH', amount: '10.00' }],
      }).expect(201);
      expect(split.body.data.amount).toBe('20.00');
    });

    it('tells the web POS tap to phone is on (test mode)', async () => {
      const res = await request(app)
        .get(api('/card-payments/config'))
        .set(cashier.auth)
        .expect(200);
      expect(res.body.data).toMatchObject({
        enabled: false,
        testMode: true,
        currency: 'USD',
        tapToPhone: { enabled: true, mode: 'mock' },
      });
    });

    it('the cashier can withdraw a request until a phone takes it', async () => {
      const order = await cart();
      const { paymentId } = (await payCard(order.id).expect(201)).body.data;
      const cancel = (id: string, session: Session) =>
        request(app)
          .post(api(`/payments/${id}/cancel`))
          .set(session.auth);
      await cancel(paymentId, phoneUser).expect(403);
      const res = await cancel(paymentId, cashier).expect(200);
      expect(res.body.data).toMatchObject({ status: 'CANCELLED', outcome: 'cancelled' });
      await cancel(paymentId, cashier).expect(200);
      expect((await claim(paymentId)).body.error.code).toBe('PAYMENT_NOT_PENDING');

      // Once a phone has it, only the phone can end it.
      const next = (await payCard(order.id).expect(201)).body.data.paymentId;
      await claim(next).expect(200);
      const busy = await cancel(next, cashier).expect(409);
      expect(busy.body.error.code).toBe('PHONE_ALREADY_CHARGING');
    });

    it("refuses another cashier's cart", async () => {
      const order = await cart();
      await request(app)
        .post(api(`/orders/${order.id}/pay-card`))
        .set(phoneUser.auth)
        .set('Idempotency-Key', newKey())
        .send({})
        .expect(403);
    });
  });

  describe('the phone', () => {
    it('lists, claims (one phone only) and completes the sale on approval', async () => {
      const order = await cart('12.50', '2');
      const { paymentId } = (await payCard(order.id).expect(201)).body.data;

      const pending = await request(app)
        .get(api(`/payments/pending?deviceId=${PHONE_A}`))
        .set(phoneUser.auth)
        .expect(200);
      const listed = pending.body.data.find(
        (p: { paymentId: string }) => p.paymentId === paymentId,
      );
      expect(listed).toMatchObject({
        amount: '25.00',
        currency: 'USD',
        claimedByThisDevice: false,
      });

      const charge = await claim(paymentId).expect(200);
      expect(charge.body.data).toMatchObject({ paymentId, amount: '25.00', currency: 'USD' });
      // Same phone again (app restarted): fine.
      await claim(paymentId).expect(200);
      // Another phone: refused, and it no longer sees the payment.
      const taken = await claim(paymentId, PHONE_B, otherPhoneUser).expect(409);
      expect(taken.body.error.code).toBe('CLAIMED_BY_ANOTHER_DEVICE');
      const forB = await request(app)
        .get(api(`/payments/pending?deviceId=${PHONE_B}`))
        .set(otherPhoneUser.auth)
        .expect(200);
      expect(forB.body.data.map((p: { paymentId: string }) => p.paymentId)).not.toContain(
        paymentId,
      );
      const forA = await request(app)
        .get(api(`/payments/pending?deviceId=${PHONE_A}`))
        .set(phoneUser.auth)
        .expect(200);
      expect(
        forA.body.data.find((p: { paymentId: string }) => p.paymentId === paymentId),
      ).toMatchObject({ claimedByThisDevice: true });

      // Only the claiming phone may report.
      await report(
        paymentId,
        { result: 'APPROVED', transactionId: txn() },
        PHONE_B,
        otherPhoneUser,
      ).expect(403);
      // APPROVED needs the SDK's transaction id.
      await report(paymentId, { result: 'APPROVED' }).expect(422);

      const transactionId = txn();
      const approved = await report(paymentId, {
        result: 'APPROVED',
        transactionId,
        authCode: 'A1B2C3',
        last4: '0119',
        cardBrand: 'VISA',
        amount: '25.00',
        currency: 'USD',
      }).expect(200);
      expect(approved.headers['idempotent-replayed']).toBe('false');
      expect(approved.body.data).toMatchObject({
        status: 'APPROVED',
        outcome: 'paid',
        saleStatus: 'COMPLETED',
        last4: '0119',
        providerTxnId: transactionId,
        claimedDeviceId: PHONE_A,
      });

      // The sale belongs to the web cashier, paid with a CARD tender linked to this payment.
      const sale = await prisma.sale.findUniqueOrThrow({
        where: { id: order.id },
        include: { payments: true },
      });
      expect(sale.cashierId).toBe(cashier.user.id);
      expect(sale.payments).toHaveLength(1);
      expect(sale.payments[0]).toMatchObject({
        method: 'CARD',
        cardPaymentId: paymentId,
        reference: transactionId,
        provider: 'tap-to-phone',
      });

      // The same report again (lost response): nothing changes.
      const replay = await report(paymentId, {
        result: 'APPROVED',
        transactionId,
        last4: '0119',
      }).expect(200);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      // A contradicting report is refused.
      const conflict = await report(paymentId, { result: 'DECLINED' }).expect(409);
      expect(conflict.body.error.code).toBe('RESULT_CONFLICT');
      expect(await prisma.payment.count({ where: { saleId: order.id } })).toBe(1);

      const web = await status(paymentId);
      expect(web).toMatchObject({ outcome: 'paid' });
      const trail = await prisma.cardPaymentEvent.findMany({
        where: { cardPaymentId: paymentId },
        orderBy: { createdAt: 'asc' },
      });
      expect(trail.map((e) => e.type)).toEqual(
        expect.arrayContaining(['CREATED', 'CLAIMED', 'STATUS_CHANGED']),
      );
      expect(trail.find((e) => e.type === 'STATUS_CHANGED')).toMatchObject({ source: 'DEVICE' });
      // Never more than the last four digits.
      expect(JSON.stringify(trail)).not.toMatch(/\d{12,19}/);
    });

    it('declined and cancelled leave the cart open for another try', async () => {
      const { order, id } = await claimed();
      const declined = await report(id, { result: 'DECLINED', errorCode: 'DECLINED' }).expect(200);
      expect(declined.body.data).toMatchObject({ status: 'DECLINED', outcome: 'declined' });
      await report(id, { result: 'DECLINED', errorCode: 'DECLINED' }).expect(200);

      const retry = await payCard(order.id).expect(201);
      await claim(retry.body.data.paymentId).expect(200);
      const cancelled = await report(retry.body.data.paymentId, { result: 'CANCELLED' }).expect(
        200,
      );
      expect(cancelled.body.data).toMatchObject({ status: 'CANCELLED', outcome: 'cancelled' });
      const sale = await prisma.sale.findUniqueOrThrow({ where: { id: order.id } });
      expect(sale.status).toBe('HELD');
    });

    it('stops a cash checkout while the phone is charging', async () => {
      const { order } = await claimed();
      const res = await request(app)
        .post(api(`/pos/carts/${order.id}/checkout`))
        .set(cashier.auth)
        .set('Idempotency-Key', newKey())
        .send({ payments: [{ method: 'CASH', amount: '100.00' }] })
        .expect(409);
      expect(res.body.error.code).toBe('CARD_PAYMENT_IN_PROGRESS');
    });

    it('flags an approval for a different amount instead of completing the sale', async () => {
      const { order, id } = await claimed('12.50', '2');
      const res = await report(id, {
        result: 'APPROVED',
        transactionId: txn(),
        amount: '2.50',
        currency: 'USD',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'APPROVED',
        outcome: 'attention',
        errorCode: 'CHECK_GATEWAY',
      });
      expect((await prisma.sale.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
        'HELD',
      );
    });
  });

  describe('timeouts', () => {
    it('expires a payment no phone picked up (nothing was charged)', async () => {
      const order = await cart();
      const { paymentId } = (await payCard(order.id).expect(201)).body.data;
      await prisma.cardPayment.update({
        where: { id: paymentId },
        data: { createdAt: new Date(Date.now() - 60 * 60_000) },
      });
      expect(await status(paymentId)).toMatchObject({
        status: 'FAILED',
        outcome: 'failed',
        errorCode: 'EXPIRED',
      });
      const late = await claim(paymentId).expect(409);
      expect(late.body.error.code).toBe('PAYMENT_NOT_PENDING');
    });

    it('a claimed payment with no result fails as "check"; a late approval still completes it', async () => {
      const { order, id } = await claimed();
      await prisma.cardPayment.update({
        where: { id },
        data: { claimedAt: new Date(Date.now() - 60 * 60_000) },
      });
      const result = await cardPaymentService.reconcile();
      expect(result.expired).toBeGreaterThanOrEqual(1);
      expect(await status(id)).toMatchObject({ status: 'FAILED', errorCode: 'CHECK_GATEWAY' });

      // The phone comes back online and reports what really happened.
      const late = await report(id, { result: 'APPROVED', transactionId: txn() }).expect(200);
      expect(late.body.data).toMatchObject({ status: 'APPROVED', saleStatus: 'COMPLETED' });
      expect((await prisma.sale.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
        'COMPLETED',
      );
    });

    it('a late "not charged" clears the check flag', async () => {
      const { id } = await claimed();
      await prisma.cardPayment.update({
        where: { id },
        data: { claimedAt: new Date(Date.now() - 60 * 60_000) },
      });
      await cardPaymentService.reconcile();
      const res = await report(id, { result: 'CANCELLED' }).expect(200);
      expect(res.body.data).toMatchObject({ status: 'FAILED', errorCode: 'CANCELLED' });
    });
  });

  describe('reversals and the daily check', () => {
    it('a cancelled sale is flagged for a refund in the Business Center, then recorded', async () => {
      const { order, id } = await claimed('12.50', '2');
      await report(id, { result: 'APPROVED', transactionId: txn() }).expect(200);

      // Tap money is never moved from the server.
      const manual = await request(app)
        .post(api(`/card-payments/${id}/void`))
        .set(manager.auth)
        .send({ reason: 'Customer changed mind' })
        .expect(422);
      expect(manual.body.error.code).toBe('TAP_TO_PHONE_REVERSAL');

      await request(app)
        .post(api(`/sales/${order.id}/cancel`))
        .set(manager.auth)
        .send({ reason: 'Customer changed mind' })
        .expect(200);
      expect(await status(id, manager)).toMatchObject({
        status: 'APPROVED',
        errorCode: 'CHECK_GATEWAY',
      });

      // Cashiers cannot check payments off.
      await request(app)
        .post(api(`/card-payments/${id}/verify`))
        .set(cashier.auth)
        .send({ note: 'Looks fine' })
        .expect(403);
      // Money is owed back: just ticking it off is not enough.
      const notYet = await request(app)
        .post(api(`/card-payments/${id}/verify`))
        .set(manager.auth)
        .send({ note: 'Seen in Business Center' })
        .expect(422);
      expect(notYet.body.error.code).toBe('RECORD_REFUND');

      const tooMuch = await request(app)
        .post(api(`/card-payments/${id}/verify`))
        .set(manager.auth)
        .send({ note: 'Refunded in Business Center', refundedAmount: '99.00' })
        .expect(422);
      expect(tooMuch.body.error.code).toBe('REFUND_TOO_LARGE');

      const done = await request(app)
        .post(api(`/card-payments/${id}/verify`))
        .set(manager.auth)
        .send({ note: 'Refunded in Business Center', refundedAmount: '25.00' })
        .expect(200);
      expect(done.body.data).toMatchObject({
        status: 'REFUNDED',
        refundedAmount: '25.00',
        errorCode: null,
        verifiedBy: { id: manager.user.id },
      });
      expect(
        await prisma.auditLog.count({ where: { action: 'CARD_PAYMENT_VERIFIED', entityId: id } }),
      ).toBe(1);

      // Nothing for the reconciliation job to do any more.
      await cardPaymentService.reconcile(new Date(Date.now() + 60 * 60_000));
      expect((await status(id, manager)).status).toBe('REFUNDED');
    });

    it('lists unchecked tap payments for the daily check', async () => {
      const { id } = await claimed();
      await report(id, { result: 'APPROVED', transactionId: txn() }).expect(200);
      const before = await request(app)
        .get(api('/card-payments?provider=tap-to-phone&verified=false&limit=100'))
        .set(manager.auth)
        .expect(200);
      expect(before.body.data.map((p: { id: string }) => p.id)).toContain(id);

      await request(app)
        .post(api(`/card-payments/${id}/verify`))
        .set(manager.auth)
        .send({ note: 'Matches Business Center' })
        .expect(200);
      const after = await request(app)
        .get(api('/card-payments?provider=tap-to-phone&verified=false&limit=100'))
        .set(manager.auth)
        .expect(200);
      expect(after.body.data.map((p: { id: string }) => p.id)).not.toContain(id);
    });

    it('web card payments are not checked by hand', async () => {
      const web = await prisma.cardPayment.findFirst({
        where: { provider: { not: 'tap-to-phone' } },
      });
      if (!web) return;
      const res = await request(app)
        .post(api(`/card-payments/${web.id}/verify`))
        .set(manager.auth)
        .send({ note: 'n/a' })
        .expect(422);
      expect(res.body.error.code).toBe('NOT_TAP_TO_PHONE');
    });
  });
});
