/**
 * Payment terminals: pairing with a one-time code from Settings → Terminals,
 * heartbeats and the live status list, turning a terminal off, disconnecting.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { createSession, setupTestDatabase } from '../helpers/db.js';

type Session = Awaited<ReturnType<typeof createSession>>;

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;
let counter = 0;
const newDeviceId = () => `android-test-${Date.now().toString(36)}-${++counter}`;

describe.skipIf(!enabled)('payment terminals', () => {
  let hq: string;
  let otherBranch: string;
  let admin: Session;
  let manager: Session;
  let cashier: Session;

  const makeCode = (body: Record<string, unknown> = {}) =>
    request(app).post(api('/devices/pairing-codes')).set(admin.auth).send(body);

  const pair = (code: string, deviceId: string, session = cashier) =>
    request(app)
      .post(api('/devices/pair'))
      .set(session.auth)
      .send({ code, deviceId, model: 'Pixel 9', osVersion: '16', appVersion: '1.0.0' });

  const heartbeat = (deviceId: string, body: Record<string, unknown> = {}, session = cashier) =>
    request(app)
      .post(api('/devices/heartbeat'))
      .set(session.auth)
      .send({ deviceId, state: 'idle', readerReady: true, ...body });

  async function paired(name = 'Till phone') {
    const code = await makeCode({ name, branchId: hq }).expect(201);
    const deviceId = newDeviceId();
    const res = await pair(code.body.data.code, deviceId).expect(201);
    return { deviceId, id: res.body.data.id as string, pairingId: code.body.data.id as string };
  }

  const list = async (session = admin) =>
    (await request(app).get(api('/devices')).set(session.auth).expect(200)).body.data as Array<
      Record<string, unknown> & { id: string }
    >;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    const branch = await prisma.branch.create({ data: { code: 'TERM2', name: 'Second shop' } });
    otherBranch = branch.id;
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('pairs a phone with a one-time code and shows it in the list', async () => {
    const code = await makeCode({ name: 'Till 1', branchId: hq }).expect(201);
    expect(code.body.data.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // Only the hash is stored.
    const stored = await prisma.devicePairingCode.findUniqueOrThrow({
      where: { id: code.body.data.id },
    });
    expect(stored.codeHash).not.toContain(code.body.data.code.replace('-', ''));

    const waiting = await request(app)
      .get(api(`/devices/pairing-codes/${code.body.data.id}`))
      .set(admin.auth)
      .expect(200);
    expect(waiting.body.data.status).toBe('waiting');

    const deviceId = newDeviceId();
    // Lower case and without the dash also works (typed on a phone).
    const res = await pair(code.body.data.code.replace('-', '').toLowerCase(), deviceId).expect(
      201,
    );
    expect(res.body.data).toMatchObject({
      name: 'Till 1',
      deviceId,
      isActive: true,
      connection: 'online',
      model: 'Pixel 9',
      branch: { id: hq },
    });

    const done = await request(app)
      .get(api(`/devices/pairing-codes/${code.body.data.id}`))
      .set(admin.auth)
      .expect(200);
    expect(done.body.data).toMatchObject({ status: 'paired', device: { deviceId } });

    // Single use.
    const again = await pair(code.body.data.code, newDeviceId()).expect(422);
    expect(again.body.error.code).toBe('INVALID_PAIRING_CODE');

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'DEVICE_PAIRED', entityId: res.body.data.id },
    });
    expect(audit).not.toBeNull();
  });

  it('refuses wrong and expired codes', async () => {
    expect((await pair('ABCD-EFGH', newDeviceId()).expect(422)).body.error.code).toBe(
      'INVALID_PAIRING_CODE',
    );
    const code = await makeCode({}).expect(201);
    await prisma.devicePairingCode.update({
      where: { id: code.body.data.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await pair(code.body.data.code, newDeviceId()).expect(422);
    const status = await request(app)
      .get(api(`/devices/pairing-codes/${code.body.data.id}`))
      .set(admin.auth)
      .expect(200);
    expect(status.body.data.status).toBe('expired');
  });

  it('only users of the terminal branch can pair it', async () => {
    const code = await makeCode({ branchId: otherBranch }).expect(201);
    const res = await pair(code.body.data.code, newDeviceId()).expect(403);
    expect(res.body.error.code).toBe('BRANCH_ACCESS_DENIED');
    // The code was not used up by the refused attempt.
    const row = await prisma.devicePairingCode.findUniqueOrThrow({
      where: { id: code.body.data.id },
    });
    expect(row.usedAt).toBeNull();
  });

  it('needs settings permissions to make codes and manage terminals', async () => {
    await request(app).post(api('/devices/pairing-codes')).set(cashier.auth).send({}).expect(403);
    await request(app).get(api('/devices')).set(cashier.auth).expect(403);
    // Managers may look but not change.
    await request(app).get(api('/devices')).set(manager.auth).expect(200);
    await request(app).post(api('/devices/pairing-codes')).set(manager.auth).send({}).expect(403);
  });

  it('heartbeats drive the live status', async () => {
    const { deviceId, id } = await paired('Status phone');
    await heartbeat(deviceId, {
      state: 'attention',
      readerReady: false,
      problems: ['NFC is off'],
      batteryPercent: 18,
      charging: false,
      appVersion: '1.0.1',
    }).expect(200);
    let device = (await list()).find((d) => d.id === id)!;
    expect(device).toMatchObject({
      connection: 'online',
      state: 'attention',
      readerReady: false,
      problems: ['NFC is off'],
      batteryPercent: 18,
      appVersion: '1.0.1',
      lastUser: { id: cashier.user.id },
    });

    // Not heard from for 2 minutes: offline, and its old state is not shown.
    await prisma.paymentDevice.update({
      where: { id },
      data: { lastSeenAt: new Date(Date.now() - 120_000) },
    });
    device = (await list()).find((d) => d.id === id)!;
    expect(device).toMatchObject({ connection: 'offline', state: null, readerReady: false });
  });

  it('renames, moves and turns a terminal off and on', async () => {
    const { deviceId, id } = await paired();
    const renamed = await request(app)
      .patch(api(`/devices/${id}`))
      .set(admin.auth)
      .send({ name: 'Front till' })
      .expect(200);
    expect(renamed.body.data.name).toBe('Front till');

    await request(app)
      .patch(api(`/devices/${id}`))
      .set(admin.auth)
      .send({ isActive: false })
      .expect(200);
    const off = await heartbeat(deviceId).expect(403);
    expect(off.body.error.code).toBe('DEVICE_DISABLED');
    // Still shown as online (it is alive), but turned off.
    expect((await list()).find((d) => d.id === id)).toMatchObject({
      isActive: false,
      connection: 'online',
    });

    await request(app)
      .patch(api(`/devices/${id}`))
      .set(admin.auth)
      .send({ isActive: true });
    await heartbeat(deviceId).expect(200);

    // Moved to a branch the cashier does not work in: they cannot use it.
    await request(app)
      .patch(api(`/devices/${id}`))
      .set(admin.auth)
      .send({ branchId: otherBranch })
      .expect(200);
    expect((await heartbeat(deviceId).expect(403)).body.error.code).toBe('BRANCH_ACCESS_DENIED');
    // And the hq manager no longer sees it.
    expect((await list(manager)).some((d) => d.id === id)).toBe(false);
  });

  it('disconnecting forgets the phone until it is paired again', async () => {
    const { deviceId, id } = await paired();
    await request(app)
      .delete(api(`/devices/${id}`))
      .set(admin.auth)
      .expect(204);
    expect((await heartbeat(deviceId).expect(403)).body.error.code).toBe('DEVICE_NOT_PAIRED');
    expect((await list()).some((d) => d.id === id)).toBe(false);

    // A new code reconnects the same install.
    const code = await makeCode({ name: 'Back again', branchId: hq }).expect(201);
    const res = await pair(code.body.data.code, deviceId).expect(201);
    expect(res.body.data).toMatchObject({ deviceId, name: 'Back again', isActive: true });
    await heartbeat(deviceId).expect(200);
  });
});
