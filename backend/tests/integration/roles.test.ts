import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { ALL_PERMISSIONS } from '../../src/constants/permissions.js';
import { createSession, setupTestDatabase, type Session } from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

describe.skipIf(!enabled)('roles & permissions', () => {
  let admin: Session;
  let hq: string;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const roleId = async (name: string) =>
    (await prisma.role.findUniqueOrThrow({ where: { name } })).id;

  it('lists the five system roles; ADMIN has every permission', async () => {
    const res = await request(app).get(api('/roles?limit=50')).set(admin.auth);
    expect(res.status).toBe(200);
    const names = (res.body.data as Array<{ name: string }>).map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining(['ADMIN', 'MANAGER', 'CASHIER', 'INVENTORY_MANAGER', 'ACCOUNTANT']),
    );
    const adminRole = (res.body.data as Array<{ name: string; permissions: string[] }>).find(
      (r) => r.name === 'ADMIN',
    )!;
    expect(adminRole.permissions).toHaveLength(ALL_PERMISSIONS.length);
  });

  it('lists permissions flat and grouped by module', async () => {
    const flat = await request(app).get(api('/permissions')).set(admin.auth);
    expect(flat.body.data).toHaveLength(ALL_PERMISSIONS.length);
    const grouped = await request(app).get(api('/permissions/grouped')).set(admin.auth);
    expect(
      grouped.body.data.find((g: { module: string }) => g.module === 'pos').permissions.length,
    ).toBeGreaterThan(0);
  });

  it('creates, updates, re-permissions and deletes a custom role', async () => {
    const created = await request(app)
      .post(api('/roles'))
      .set(admin.auth)
      .send({
        name: 'shift supervisor',
        displayName: 'Shift Supervisor',
        permissions: ['pos:sell', 'sales:view'],
      });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      name: 'SHIFT_SUPERVISOR',
      isSystem: false,
      userCount: 0,
    });

    const id = created.body.data.id as string;
    const perms = await request(app)
      .put(api(`/roles/${id}/permissions`))
      .set(admin.auth)
      .send({ permissions: ['pos:sell', 'sales:view', 'sales:cancel'] });
    expect(perms.status).toBe(200);
    expect(perms.body.data.permissions).toEqual(['pos:sell', 'sales:cancel', 'sales:view']);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'ROLE_PERMISSIONS_UPDATED', entityId: id },
    });
    expect(audit?.metadata).toMatchObject({ added: ['sales:cancel'], removed: [] });

    const unknownPerm = await request(app)
      .put(api(`/roles/${id}/permissions`))
      .set(admin.auth)
      .send({ permissions: ['everything:all'] });
    expect(unknownPerm.status).toBe(422);

    expect(
      (
        await request(app)
          .patch(api(`/roles/${id}`))
          .set(admin.auth)
          .send({ displayName: 'Supervisor' })
      ).body.data.displayName,
    ).toBe('Supervisor');
    expect(
      (
        await request(app)
          .delete(api(`/roles/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(204);
  });

  it('protects system roles', async () => {
    const cashier = await roleId('CASHIER');
    const adminRoleId = await roleId('ADMIN');
    expect(
      (
        await request(app)
          .delete(api(`/roles/${cashier}`))
          .set(admin.auth)
      ).body.error.code,
    ).toBe('SYSTEM_ROLE');
    expect(
      (
        await request(app)
          .patch(api(`/roles/${cashier}`))
          .set(admin.auth)
          .send({ name: 'TELLER' })
      ).body.error.code,
    ).toBe('SYSTEM_ROLE');
    expect(
      (
        await request(app)
          .put(api(`/roles/${adminRoleId}/permissions`))
          .set(admin.auth)
          .send({ permissions: [] })
      ).body.error.code,
    ).toBe('SYSTEM_ROLE');
    // Display names of system roles can still be customised.
    expect(
      (
        await request(app)
          .patch(api(`/roles/${cashier}`))
          .set(admin.auth)
          .send({ displayName: 'Till Operator' })
      ).status,
    ).toBe(200);
  });

  it('refuses to delete a role that still has users', async () => {
    const role = await prisma.role.create({ data: { name: 'TEMP_ROLE', displayName: 'Temp' } });
    await createSession(app, { role: 'TEMP_ROLE' });
    const res = await request(app)
      .delete(api(`/roles/${role.id}`))
      .set(admin.auth);
    expect(res.status).toBe(409);
  });

  it('prevents granting permissions the actor does not hold', async () => {
    // A custom role that may manage roles but holds little else.
    const limited = await prisma.role.create({
      data: { name: 'ROLE_EDITOR', displayName: 'Role editor' },
    });
    const perms = await prisma.permission.findMany({
      where: { key: { in: ['roles:view', 'roles:manage', 'pos:sell'] } },
    });
    await prisma.rolePermission.createMany({
      data: perms.map((p) => ({ roleId: limited.id, permissionId: p.id })),
    });
    const editor = await createSession(app, { role: 'ROLE_EDITOR' });

    const res = await request(app)
      .post(api('/roles'))
      .set(editor.auth)
      .send({ name: 'SNEAKY', displayName: 'Sneaky', permissions: ['pos:sell', 'users:create'] });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({
      code: 'PRIVILEGE_ESCALATION',
      details: { missingPermissions: ['users:create'] },
    });

    const ok = await request(app)
      .post(api('/roles'))
      .set(editor.auth)
      .send({ name: 'TILL', displayName: 'Till', permissions: ['pos:sell'] });
    expect(ok.status).toBe(201);

    const own = await request(app)
      .put(api(`/roles/${limited.id}/permissions`))
      .set(editor.auth)
      .send({ permissions: ['roles:view'] });
    expect(own.status).toBe(403);
  });

  it('permission changes take effect on existing sessions immediately', async () => {
    const role = await prisma.role.create({ data: { name: 'VIEWER', displayName: 'Viewer' } });
    const usersView = await prisma.permission.findUniqueOrThrow({ where: { key: 'users:view' } });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: usersView.id } });
    const viewer = await createSession(app, { role: 'VIEWER', branchIds: [hq] });

    expect((await request(app).get(api('/users')).set(viewer.auth)).status).toBe(200);
    await request(app)
      .put(api(`/roles/${role.id}/permissions`))
      .set(admin.auth)
      .send({ permissions: [] })
      .expect(200);
    expect((await request(app).get(api('/users')).set(viewer.auth)).status).toBe(403);
  });
});
