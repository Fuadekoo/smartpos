import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { runMaintenance } from '../../src/jobs/maintenance.job.js';
import { settingsService } from '../../src/services/settings.service.js';
import { createSession, setupTestDatabase, type Session } from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

describe.skipIf(!enabled)('settings, audit logs and maintenance', () => {
  let hq: string;
  let other: string;
  let admin: Session;
  let manager: Session; // settings:view only
  let accountant: Session; // audit_logs:view, HQ only

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    other = (await prisma.branch.create({ data: { code: 'ADM2', name: 'Admin Branch 2' } })).id;
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
    accountant = await createSession(app, { role: 'ACCOUNTANT', branchIds: [hq] });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('settings', () => {
    it('lists every setting with its default and current value', async () => {
      const res = await request(app).get(api('/settings')).set(manager.auth);
      expect(res.status).toBe(200);
      const returnWindow = res.body.data.find(
        (s: { key: string }) => s.key === 'sales.returnWindowDays',
      );
      expect(returnWindow).toMatchObject({
        value: 7,
        default: 7,
        isDefault: false,
        branchOverride: true,
      });
      expect(res.body.data.map((s: { key: string }) => s.key)).toContain('business.profile');
    });

    it('validates and saves values, auditing every change', async () => {
      expect(
        (
          await request(app)
            .put(api('/settings/sales.returnWindowDays'))
            .set(manager.auth)
            .send({ value: 14 })
        ).status,
      ).toBe(403);

      const bad = await request(app)
        .put(api('/settings/sales.returnWindowDays'))
        .set(admin.auth)
        .send({ value: 'fourteen' });
      expect(bad.status).toBe(422);
      expect(bad.body.error.details[0].path).toBe('value');
      const unknownField = await request(app)
        .put(api('/settings/business.profile'))
        .set(admin.auth)
        .send({ value: { name: 'Shop', hackerField: true } });
      expect(unknownField.status).toBe(422);
      expect(
        (await request(app).put(api('/settings/does.not.exist')).set(admin.auth).send({ value: 1 }))
          .status,
      ).toBe(404);

      const ok = await request(app)
        .put(api('/settings/sales.returnWindowDays'))
        .set(admin.auth)
        .send({ value: 14 });
      expect(ok.body.data).toMatchObject({
        key: 'sales.returnWindowDays',
        value: 14,
        branchId: null,
      });
      expect(await settingsService.get('sales.returnWindowDays')).toBe(14);

      const profile = await request(app)
        .put(api('/settings/business.profile'))
        .set(admin.auth)
        .send({ value: { name: 'Addis Fresh Market', tinNumber: '0011223344' } });
      expect(profile.body.data.value).toMatchObject({
        name: 'Addis Fresh Market',
        tinNumber: '0011223344',
        email: null,
      });

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'SETTING_UPDATED', entityId: 'sales.returnWindowDays' },
      });
      expect(audit.oldValues).toEqual({ value: 7 });
      expect(audit.newValues).toEqual({ value: 14 });
    });

    it('supports branch overrides where allowed, and resetting them', async () => {
      const override = await request(app)
        .put(api('/settings/pos.requireOpenShift'))
        .set(admin.auth)
        .send({ value: false, branchId: other });
      expect(override.body.data).toMatchObject({ value: false, branchId: other });
      expect(await settingsService.get('pos.requireOpenShift', other)).toBe(false);
      expect(await settingsService.get('pos.requireOpenShift', hq)).toBe(true); // global unchanged

      const notAllowed = await request(app)
        .put(api('/settings/tax.pricesIncludeTax'))
        .set(admin.auth)
        .send({ value: true, branchId: other });
      expect(notAllowed.body.error.code).toBe('NO_BRANCH_OVERRIDE');

      const reset = await request(app)
        .delete(api(`/settings/pos.requireOpenShift?branchId=${other}`))
        .set(admin.auth);
      expect(reset.body.data.value).toBe(true);

      const resetGlobal = await request(app)
        .delete(api('/settings/sales.returnWindowDays'))
        .set(admin.auth);
      expect(resetGlobal.body.data.value).toBe(7);
    });
  });

  describe('audit logs', () => {
    it('searches the audit trail with filters', async () => {
      const res = await request(app)
        .get(api('/audit-logs?action=SETTING_UPDATED&entityType=BusinessSetting'))
        .set(admin.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThan(0);
      expect(res.body.data.every((e: { action: string }) => e.action === 'SETTING_UPDATED')).toBe(
        true,
      );
      expect(res.body.data[0].user).toMatchObject({ email: expect.any(String) });

      const actions = await request(app).get(api('/audit-logs/actions')).set(admin.auth);
      expect(actions.body.data).toEqual(
        expect.arrayContaining(['LOGIN_SUCCESS', 'SETTING_UPDATED']),
      );

      const one = await request(app)
        .get(api(`/audit-logs/${res.body.data[0].id}`))
        .set(admin.auth);
      expect(one.body.data.id).toBe(res.body.data[0].id);
    });

    it('limits branch-scoped users to their branches', async () => {
      const res = await request(app).get(api('/audit-logs?limit=100')).set(accountant.auth);
      expect(res.status).toBe(200);
      expect(
        res.body.data.every((e: { branch: { id: string } | null }) => e.branch?.id === hq),
      ).toBe(true);
      const global = await prisma.auditLog.findFirstOrThrow({ where: { branchId: null } });
      expect(
        (
          await request(app)
            .get(api(`/audit-logs/${global.id}`))
            .set(accountant.auth)
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(api(`/audit-logs?branchId=${other}`))
            .set(accountant.auth)
        ).status,
      ).toBe(403);
      expect((await request(app).get(api('/audit-logs')).set(manager.auth)).status).toBe(200); // managers can view audit logs
    });
  });

  describe('maintenance', () => {
    it('removes expired tokens and keys but keeps live ones', async () => {
      const user = await prisma.user.findFirstOrThrow();
      const old = new Date(Date.now() - 40 * 86_400_000);
      await prisma.refreshToken.createMany({
        data: [
          {
            userId: user.id,
            tokenHash: 'expired-long-ago',
            familyId: crypto.randomUUID(),
            expiresAt: old,
          },
          {
            userId: user.id,
            tokenHash: 'still-valid',
            familyId: crypto.randomUUID(),
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        ],
      });
      await prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash: 'old-reset', expiresAt: old },
      });
      await prisma.idempotencyKey.create({
        data: {
          key: 'stale',
          userId: user.id,
          method: 'POST',
          path: '/x',
          requestHash: 'h',
          expiresAt: old,
        },
      });

      const result = await runMaintenance();
      expect(result.refreshTokens).toBeGreaterThanOrEqual(1);
      expect(result.resetTokens).toBeGreaterThanOrEqual(1);
      expect(result.idempotencyKeys).toBe(1);
      expect(
        await prisma.refreshToken.findUnique({ where: { tokenHash: 'still-valid' } }),
      ).not.toBeNull();
      expect(
        await prisma.refreshToken.findUnique({ where: { tokenHash: 'expired-long-ago' } }),
      ).toBeNull();
    });
  });
});
