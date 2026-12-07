import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import {
  createSession,
  createTestUser,
  DEFAULT_PASSWORD,
  login,
  setupTestDatabase,
  type Session,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

describe.skipIf(!enabled)('users', () => {
  let hq: string;
  let branchB: string;
  let admin: Session & { user: { id: string } };
  let cashierRoleId: string;
  let adminRoleId: string;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    branchB = (await prisma.branch.create({ data: { code: 'B2', name: 'Bole Branch' } })).id;
    const roles = await prisma.role.findMany();
    const id = (name: string) => roles.find((r) => r.name === name)!.id;
    cashierRoleId = id('CASHIER');
    adminRoleId = id('ADMIN');
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const newUser = (overrides: Record<string, unknown> = {}) => ({
    firstName: 'Abebe',
    lastName: 'Kebede',
    email: `abebe.${Date.now()}.${Math.random().toString(36).slice(2)}@example.test`,
    password: 'Start1234!',
    roleId: cashierRoleId,
    branchIds: [hq],
    ...overrides,
  });

  it('denies users without permission', async () => {
    const cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    const res = await request(app).get(api('/users')).set(cashier.auth);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { required: ['users:view'] },
    });
  });

  it('creates a user (with audit log) and never exposes the password hash', async () => {
    const body = newUser();
    const res = await request(app).post(api('/users')).set(admin.auth).send(body);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      email: body.email,
      fullName: 'Abebe Kebede',
      role: { name: 'CASHIER' },
      branches: [{ id: hq }],
      defaultBranchId: hq,
      mustChangePassword: true,
      isActive: true,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
    expect(JSON.stringify(res.body)).not.toContain(body.password);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'USER_CREATED', entityId: res.body.data.id },
    });
    expect(audit?.userId).toBe(admin.user.id);

    const dup = await request(app)
      .post(api('/users'))
      .set(admin.auth)
      .send({ ...newUser(), email: body.email });
    expect(dup.status).toBe(409);
  });

  it('lists with pagination, search and filters', async () => {
    await request(app)
      .post(api('/users'))
      .set(admin.auth)
      .send(newUser({ firstName: 'Searchable', lastName: 'Person' }));
    const res = await request(app)
      .get(api('/users?search=searchable&limit=5&sortBy=firstName&sortOrder=asc'))
      .set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].firstName).toBe('Searchable');
    expect(res.body.meta.pagination).toMatchObject({ page: 1, limit: 5, total: 1 });

    const bad = await request(app).get(api('/users?sortBy=passwordHash')).set(admin.auth);
    expect(bad.status).toBe(422);
  });

  it('updates profile, role and branches', async () => {
    const created = await request(app).post(api('/users')).set(admin.auth).send(newUser());
    const res = await request(app)
      .patch(api(`/users/${created.body.data.id}`))
      .set(admin.auth)
      .send({ firstName: 'Updated', branchIds: [hq, branchB], defaultBranchId: branchB });
    expect(res.status).toBe(200);
    expect(res.body.data.firstName).toBe('Updated');
    expect(res.body.data.branches.map((b: { id: string }) => b.id).sort()).toEqual(
      [hq, branchB].sort(),
    );
    expect(res.body.data.defaultBranchId).toBe(branchB);

    const invalid = await request(app)
      .patch(api(`/users/${created.body.data.id}`))
      .set(admin.auth)
      .send({ branchIds: [hq], defaultBranchId: branchB });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('INVALID_DEFAULT_BRANCH');
  });

  it('deactivation revokes access immediately; activation restores it', async () => {
    const target = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    const off = await request(app)
      .post(api(`/users/${target.user.id}/deactivate`))
      .set(admin.auth);
    expect(off.status).toBe(200);
    expect(off.body.data.isActive).toBe(false);

    expect((await request(app).get(api('/auth/me')).set(target.auth)).status).toBe(401);
    expect(
      (await request(app).post(api('/auth/refresh')).send({ refreshToken: target.refreshToken }))
        .status,
    ).toBe(401);
    const loginRes = await request(app)
      .post(api('/auth/login'))
      .send({ identifier: target.user.email, password: DEFAULT_PASSWORD });
    expect(loginRes.body.error.code).toBe('ACCOUNT_DISABLED');

    await request(app)
      .post(api(`/users/${target.user.id}/activate`))
      .set(admin.auth)
      .expect(200);
    await login(app, target.user.email, DEFAULT_PASSWORD);
  });

  it('admin password reset forces a change at next login', async () => {
    const target = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    const res = await request(app)
      .post(api(`/users/${target.user.id}/reset-password`))
      .set(admin.auth)
      .send({ newPassword: 'TempPass123' });
    expect(res.status).toBe(200);
    expect((await request(app).get(api('/auth/me')).set(target.auth)).status).toBe(401);

    const relog = await login(app, target.user.email, 'TempPass123');
    const blocked = await request(app).get(api('/products')).set(relog.auth);
    expect([403, 404]).toContain(blocked.status); // 403 PASSWORD_CHANGE_REQUIRED once /products exists
    const me = await request(app).get(api('/auth/me')).set(relog.auth);
    expect(me.body.data.mustChangePassword).toBe(true);
  });

  describe('privilege protection', () => {
    it('only an admin can create or modify admins', async () => {
      // A manager may update users and reset passwords, but never an admin account.
      const manager = await createSession(app, { role: 'MANAGER', hasAllBranchAccess: true });
      const modify = await request(app)
        .patch(api(`/users/${admin.user.id}`))
        .set(manager.auth)
        .send({ firstName: 'Hacked' });
      expect(modify.status).toBe(403);

      const reset = await request(app)
        .post(api(`/users/${admin.user.id}/reset-password`))
        .set(manager.auth)
        .send({ newPassword: 'Hacked123!' });
      expect(reset.status).toBe(403);

      const byAdmin = await request(app)
        .post(api('/users'))
        .set(admin.auth)
        .send(newUser({ roleId: adminRoleId, hasAllBranchAccess: true }));
      expect(byAdmin.status).toBe(201);
    });

    it('blocks assigning a role with more permissions than the actor holds', async () => {
      const manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
      const target = await createTestUser({ role: 'CASHIER', branchIds: [hq] });
      const res = await request(app)
        .patch(api(`/users/${target.user.id}`))
        .set(manager.auth)
        .send({ roleId: adminRoleId });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('PRIVILEGE_ESCALATION');
      expect(res.body.error.details.missingPermissions).toContain('roles:manage');
    });

    it('prevents self-deactivation and changing your own role', async () => {
      const selfOff = await request(app)
        .post(api(`/users/${admin.user.id}/deactivate`))
        .set(admin.auth);
      expect(selfOff.status).toBe(403);
      const selfRole = await request(app)
        .patch(api(`/users/${admin.user.id}`))
        .set(admin.auth)
        .send({ roleId: cashierRoleId });
      expect(selfRole.status).toBe(403);
    });

    it('lets an admin deactivate another admin', async () => {
      const other = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true });
      const res = await request(app)
        .post(api(`/users/${other.user.id}/deactivate`))
        .set(admin.auth);
      expect(res.status).toBe(200);
      expect((await request(app).get(api('/auth/me')).set(other.auth)).status).toBe(401);
    });
  });

  describe('branch isolation', () => {
    it('limits branch-scoped users to users of their own branches', async () => {
      const manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
      const outsider = await createTestUser({ role: 'CASHIER', branchIds: [branchB] });
      const colleague = await createTestUser({ role: 'CASHIER', branchIds: [hq] });

      const list = await request(app).get(api('/users?limit=100')).set(manager.auth);
      const ids = (list.body.data as Array<{ id: string }>).map((u) => u.id);
      expect(ids).toContain(colleague.user.id);
      expect(ids).not.toContain(outsider.user.id);
      expect(ids).not.toContain(admin.user.id); // all-branch users are hidden from branch managers

      expect(
        (
          await request(app)
            .get(api(`/users/${outsider.user.id}`))
            .set(manager.auth)
        ).status,
      ).toBe(404);
    });

    it('cannot assign branches outside the actor’s access', async () => {
      const limitedAdmin = await createSession(app, { role: 'ADMIN', branchIds: [hq] });
      const res = await request(app)
        .post(api('/users'))
        .set(limitedAdmin.auth)
        .send(newUser({ branchIds: [branchB] }));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      const all = await request(app)
        .post(api('/users'))
        .set(limitedAdmin.auth)
        .send(newUser({ hasAllBranchAccess: true }));
      expect(all.status).toBe(403);
    });
  });
});
