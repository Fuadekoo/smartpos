/**
 * Settings → Payments: gateway keys entered by an administrator, stored
 * encrypted, never returned, and the test/production switch.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { paymentConfig, reloadPaymentConfig } from '../../src/services/payments/paymentConfig.js';
import { createSession, createTestProduct, setupTestDatabase } from '../helpers/db.js';

type Session = Awaited<ReturnType<typeof createSession>>;

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

// Made-up keys in the right shapes (not real credentials).
const SANDBOX = {
  merchantId: 'test_merchant_01',
  keyId: '11111111-2222-3333-4444-555555555555',
  secretKey: 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWY=',
};
const TAP_SECRET = 'tap-device-secret-0001';

describe.skipIf(!enabled)('payment settings', () => {
  let hq: string;
  let admin: Session;
  let manager: Session;
  let cashier: Session;

  const save = (body: Record<string, unknown>) =>
    request(app).put(api('/payment-settings')).set(admin.auth).send(body);

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    await prisma.paymentGatewayCredential.deleteMany();
    await prisma.paymentGatewaySettings.deleteMany();
    await reloadPaymentConfig();
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    await prisma.businessSetting.updateMany({
      where: { key: 'pos.requireOpenShift', branchId: null },
      data: { value: false as never },
    });
  });

  afterAll(async () => {
    await prisma.paymentGatewayCredential.deleteMany();
    await prisma.paymentGatewaySettings.deleteMany();
    await reloadPaymentConfig();
    await prisma.$disconnect();
  });

  it('only administrators can see or change them', async () => {
    await request(app).get(api('/payment-settings')).set(cashier.auth).expect(403);
    await request(app).get(api('/payment-settings')).set(manager.auth).expect(403);
    const res = await request(app).get(api('/payment-settings')).set(admin.auth).expect(200);
    expect(res.body.data).toMatchObject({ source: 'env', canStoreSecrets: true });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('saves test keys encrypted, never returns them, and uses them at once', async () => {
    const res = await save({
      provider: 'visa-acceptance',
      environment: 'sandbox',
      currency: 'usd',
      tapMode: 'sdk',
      credentials: { sandbox: { ...SANDBOX, tapSecretKey: TAP_SECRET } },
    }).expect(200);

    const text = JSON.stringify(res.body);
    expect(text).not.toContain(SANDBOX.secretKey);
    expect(text).not.toContain(TAP_SECRET);
    expect(res.body.data).toMatchObject({
      source: 'database',
      provider: 'visa-acceptance',
      environment: 'sandbox',
      currency: 'USD',
      tapMode: 'sdk',
      problem: null,
      credentials: {
        sandbox: {
          merchantId: SANDBOX.merchantId,
          keyId: SANDBOX.keyId,
          secretKeySet: true,
          tapSecretKeySet: true,
          webhookSecretSet: false,
          host: 'apitest.cybersource.com',
        },
        production: { secretKeySet: false, host: 'api.cybersource.com' },
      },
    });

    // Encrypted at rest.
    const row = await prisma.paymentGatewayCredential.findUniqueOrThrow({
      where: { environment: 'sandbox' },
    });
    expect(row.secretKeyEnc).toMatch(/^v1\./);
    expect(row.secretKeyEnc).not.toContain(SANDBOX.secretKey);
    expect(row.tapSecretKeyEnc).not.toContain(TAP_SECRET);

    // In force without a restart.
    expect(paymentConfig()).toMatchObject({
      source: 'database',
      provider: 'visa-acceptance',
      environment: 'sandbox',
      merchantId: SANDBOX.merchantId,
      secretKey: SANDBOX.secretKey,
      tapSecretKey: TAP_SECRET,
    });
    const config = await request(app).get(api('/card-payments/config')).set(cashier.auth);
    expect(config.body.data).toMatchObject({
      enabled: true,
      provider: 'visa-acceptance',
      environment: 'sandbox',
      testMode: true,
      currency: 'USD',
    });

    // Audit: which keys changed, never their values.
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'PAYMENT_SETTINGS_UPDATED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(JSON.stringify(audit)).not.toContain(SANDBOX.secretKey);
    expect(audit.metadata).toMatchObject({
      changedKeys: { sandbox: expect.arrayContaining(['secretKey', 'merchantId']) },
    });
  }, 20_000);

  it('keeps a saved secret when it is left out, and removes it when emptied', async () => {
    await save({
      provider: 'visa-acceptance',
      environment: 'sandbox',
      tapMode: 'disabled',
      credentials: { sandbox: { merchantId: 'test_merchant_02' } },
    }).expect(200);
    expect(paymentConfig()).toMatchObject({
      merchantId: 'test_merchant_02',
      secretKey: SANDBOX.secretKey,
    });

    // Removing the secret key while Visa is chosen is refused.
    const refused = await save({
      provider: 'visa-acceptance',
      environment: 'sandbox',
      credentials: { sandbox: { secretKey: '' } },
    }).expect(422);
    expect(refused.body.error.code).toBe('PAYMENT_SETTINGS_INVALID');
    expect(refused.body.error.details.issues).toContainEqual({
      field: 'secretKey',
      message: 'Enter the test secret key.',
    });
    expect(paymentConfig().secretKey).toBe(SANDBOX.secretKey);
  });

  it('production needs a confirmation and its own keys', async () => {
    const unconfirmed = await save({ provider: 'visa-acceptance', environment: 'production' });
    expect(unconfirmed.status).toBe(422);
    expect(unconfirmed.body.error.code).toBe('CONFIRM_PRODUCTION');

    const noKeys = await save({
      provider: 'visa-acceptance',
      environment: 'production',
      confirmProduction: true,
    }).expect(422);
    const fields = noKeys.body.error.details.issues.map((i: { field: string }) => i.field);
    expect(fields).toEqual(
      expect.arrayContaining(['merchantId', 'keyId', 'secretKey', 'webhookSecret']),
    );

    const simulator = await save({
      provider: 'mock',
      environment: 'production',
      confirmProduction: true,
    }).expect(422);
    expect(simulator.body.error.details.issues.map((i: { field: string }) => i.field)).toContain(
      'provider',
    );
    // Nothing changed.
    expect(paymentConfig().environment).toBe('sandbox');
  });

  it('refuses badly shaped keys', async () => {
    const res = await save({
      provider: 'visa-acceptance',
      environment: 'sandbox',
      credentials: { sandbox: { secretKey: 'not base64!' } },
    }).expect(422);
    expect(JSON.stringify(res.body)).not.toContain('not base64!');
  });

  it('does not switch while a card payment is in progress', async () => {
    await save({ provider: 'disabled', environment: 'sandbox', tapMode: 'mock' }).expect(200);
    const product = await createTestProduct({ sellingPrice: '5.00' });
    await request(app)
      .post(api('/inventory/stock-in'))
      .set(admin.auth)
      .send({
        branchId: hq,
        reason: 'OPENING_STOCK',
        items: [{ productId: product.id, quantity: '5', unitCost: '1' }],
      })
      .expect(201);
    const cart = await request(app)
      .post(api('/pos/carts'))
      .set(cashier.auth)
      .send({ branchId: hq, items: [{ productId: product.id, quantity: '1' }] })
      .expect(201);
    await request(app)
      .post(api(`/orders/${cart.body.data.id}/pay-card`))
      .set(cashier.auth)
      .set('Idempotency-Key', `settings-test-${Date.now()}`)
      .send({})
      .expect(201);

    const blocked = await save({
      provider: 'disabled',
      environment: 'sandbox',
      tapMode: 'disabled',
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('PAYMENTS_IN_PROGRESS');
    expect(paymentConfig().tapMode).toBe('mock');

    await prisma.cardPayment.updateMany({
      where: { status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    await save({ provider: 'disabled', environment: 'sandbox', tapMode: 'disabled' }).expect(200);
  }, 20_000);

  it('the connection test needs the keys first and moves no money', async () => {
    const res = await request(app)
      .post(api('/payment-settings/test'))
      .set(admin.auth)
      .send({ environment: 'production' })
      .expect(200);
    expect(res.body.data).toMatchObject({ ok: false });
    expect(res.body.data.message).toMatch(/merchant ID, key ID and secret key/);
  });

  it('saved keys that cannot be decrypted switch card payments off', async () => {
    await save({
      provider: 'visa-acceptance',
      environment: 'sandbox',
      credentials: { sandbox: SANDBOX },
    }).expect(200);
    await prisma.paymentGatewayCredential.update({
      where: { environment: 'sandbox' },
      data: { secretKeyEnc: 'v1.AAAA.BBBB.CCCC' },
    });
    const config = await reloadPaymentConfig();
    expect(config.provider).toBe('disabled');
    expect(config.problem).toMatch(/cannot be read/);
    const res = await request(app).get(api('/payment-settings')).set(admin.auth).expect(200);
    expect(res.body.data.problem).toMatch(/Enter it again/);
  });
});
