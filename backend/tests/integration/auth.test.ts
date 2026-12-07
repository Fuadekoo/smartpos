import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { notificationService } from '../../src/services/notification.service.js';
import {
  createSession,
  createTestUser,
  DEFAULT_PASSWORD,
  login,
  setupTestDatabase,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

describe.skipIf(!enabled)('auth', () => {
  let branchId: string;

  beforeAll(async () => {
    ({ mainBranchId: branchId } = await setupTestDatabase());
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('login', () => {
    it('returns tokens, profile and permissions, and sets an httpOnly refresh cookie', async () => {
      const { user } = await createTestUser({ role: 'CASHIER', branchIds: [branchId] });
      const res = await request(app)
        .post(api('/auth/login'))
        .send({ identifier: user.email.toUpperCase(), password: DEFAULT_PASSWORD });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        tokenType: 'Bearer',
        user: { id: user.id, email: user.email, role: { name: 'CASHIER' } },
      });
      expect(res.body.data.accessToken).toEqual(expect.any(String));
      expect(res.body.data.user.permissions).toContain('pos:sell');
      expect(res.body.data.user.permissions).not.toContain('users:create');
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
      expect(res.headers['cache-control']).toBe('no-store');

      const cookie = String(res.headers['set-cookie']);
      expect(cookie).toMatch(/refresh_token=/);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

      const audit = await prisma.auditLog.findFirst({
        where: { action: 'LOGIN_SUCCESS', userId: user.id },
      });
      expect(audit).not.toBeNull();
    });

    it('rejects wrong passwords and unknown accounts with the same error', async () => {
      const { user } = await createTestUser({ role: 'CASHIER' });
      const wrong = await request(app)
        .post(api('/auth/login'))
        .send({ identifier: user.email, password: 'Nope12345' });
      const unknown = await request(app)
        .post(api('/auth/login'))
        .send({ identifier: 'nobody@example.test', password: 'Nope12345' });
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS' });
      expect(unknown.body.error.message).toBe(wrong.body.error.message);
    });

    it('locks the account after repeated failures, even for the right password', async () => {
      const { user } = await createTestUser({ role: 'CASHIER' });
      for (let i = 0; i < 5; i += 1) {
        await request(app)
          .post(api('/auth/login'))
          .send({ identifier: user.email, password: 'Wrong12345' });
      }
      const res = await request(app)
        .post(api('/auth/login'))
        .send({ identifier: user.email, password: DEFAULT_PASSWORD });
      expect(res.status).toBe(423);
      expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
      expect(
        await prisma.auditLog.count({ where: { action: 'ACCOUNT_LOCKED', userId: user.id } }),
      ).toBe(1);
    });

    it('rejects deactivated accounts only after the password is verified', async () => {
      const { user } = await createTestUser({ role: 'CASHIER', isActive: false });
      const res = await request(app)
        .post(api('/auth/login'))
        .send({ identifier: user.email, password: DEFAULT_PASSWORD });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
    });

    it('validates the request body', async () => {
      const res = await request(app).post(api('/auth/login')).send({ identifier: 'x' });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('protected routes', () => {
    it('requires a valid bearer token', async () => {
      expect((await request(app).get(api('/auth/me'))).status).toBe(401);
      const bad = await request(app).get(api('/auth/me')).set('Authorization', 'Bearer not-a-jwt');
      expect(bad.status).toBe(401);
      expect(bad.body.error.code).toBe('INVALID_TOKEN');
    });

    it('returns the current profile', async () => {
      const session = await createSession(app, { role: 'MANAGER', branchIds: [branchId] });
      const res = await request(app).get(api('/auth/me')).set(session.auth);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        id: session.user.id,
        branches: [{ id: branchId, code: 'HQ' }],
      });
    });

    it('rejects a refresh token used as an access token', async () => {
      const session = await createSession(app, { role: 'CASHIER' });
      const res = await request(app)
        .get(api('/auth/me'))
        .set('Authorization', `Bearer ${session.refreshToken}`);
      expect(res.status).toBe(401);
    });
  });

  describe('refresh token rotation', () => {
    it('issues a new pair and makes the old refresh token single-use', async () => {
      const session = await createSession(app, { role: 'CASHIER' });

      const first = await request(app)
        .post(api('/auth/refresh'))
        .send({ refreshToken: session.refreshToken });
      expect(first.status).toBe(200);
      const rotated = first.body.data.refreshToken as string;
      expect(rotated).not.toBe(session.refreshToken);
      expect(
        (
          await request(app)
            .get(api('/auth/me'))
            .set('Authorization', `Bearer ${first.body.data.accessToken}`)
        ).status,
      ).toBe(200);

      // Replaying the old token = theft signal: whole family revoked, including the rotated one.
      const replay = await request(app)
        .post(api('/auth/refresh'))
        .send({ refreshToken: session.refreshToken });
      expect(replay.status).toBe(401);
      expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

      const afterTheft = await request(app)
        .post(api('/auth/refresh'))
        .send({ refreshToken: rotated });
      expect(afterTheft.status).toBe(401);
      // Both the replayed original and the (now revoked) rotated token are reuse attempts.
      expect(
        await prisma.auditLog.count({
          where: { action: 'TOKEN_REUSE_DETECTED', userId: session.user.id },
        }),
      ).toBe(2);
    });

    it('accepts the refresh token from the httpOnly cookie', async () => {
      const { user } = await createTestUser({ role: 'CASHIER' });
      const agent = request.agent(app);
      await agent
        .post(api('/auth/login'))
        .send({ identifier: user.email, password: DEFAULT_PASSWORD })
        .expect(200);
      const res = await agent.post(api('/auth/refresh')).send({});
      expect(res.status).toBe(200);
      expect(res.body.data.accessToken).toEqual(expect.any(String));
    });

    it('requires a refresh token', async () => {
      const res = await request(app).post(api('/auth/refresh')).send({});
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('REFRESH_TOKEN_REQUIRED');
    });
  });

  describe('logout', () => {
    it('revokes the refresh token', async () => {
      const session = await createSession(app, { role: 'CASHIER' });
      const out = await request(app)
        .post(api('/auth/logout'))
        .send({ refreshToken: session.refreshToken });
      expect(out.status).toBe(200);
      const res = await request(app)
        .post(api('/auth/refresh'))
        .send({ refreshToken: session.refreshToken });
      expect(res.status).toBe(401);
    });

    it('logout-all revokes every session and invalidates access tokens immediately', async () => {
      const { user, password } = await createTestUser({ role: 'CASHIER' });
      const a = await login(app, user.email, password);
      const b = await login(app, user.email, password);

      const res = await request(app).post(api('/auth/logout-all')).set(a.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.revokedSessions).toBe(2);

      expect((await request(app).get(api('/auth/me')).set(b.auth)).body.error.code).toBe(
        'TOKEN_REVOKED',
      );
      expect(
        (await request(app).post(api('/auth/refresh')).send({ refreshToken: b.refreshToken }))
          .status,
      ).toBe(401);
    });
  });

  describe('password change', () => {
    it('forces a change when required, then restores access', async () => {
      const session = await createSession(app, {
        role: 'MANAGER',
        mustChangePassword: true,
        branchIds: [branchId],
      });

      const blocked = await request(app).get(api('/users')).set(session.auth);
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect((await request(app).get(api('/auth/me')).set(session.auth)).status).toBe(200);

      const changed = await request(app)
        .post(api('/auth/change-password'))
        .set(session.auth)
        .send({ currentPassword: session.password, newPassword: 'NewPassw0rd!' });
      expect(changed.status).toBe(200);
      expect(changed.body.data.user.mustChangePassword).toBe(false);

      // Old access token is revoked; the new one works.
      expect((await request(app).get(api('/auth/me')).set(session.auth)).body.error.code).toBe(
        'TOKEN_REVOKED',
      );
      const fresh = { Authorization: `Bearer ${changed.body.data.accessToken}` };
      expect((await request(app).get(api('/users')).set(fresh)).status).toBe(200);
      await login(app, session.user.email, 'NewPassw0rd!');
    });

    it('rejects a wrong current password and weak new passwords', async () => {
      const session = await createSession(app, { role: 'CASHIER' });
      const wrong = await request(app)
        .post(api('/auth/change-password'))
        .set(session.auth)
        .send({ currentPassword: 'Incorrect1', newPassword: 'NewPassw0rd!' });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.code).toBe('INVALID_CURRENT_PASSWORD');

      const weak = await request(app)
        .post(api('/auth/change-password'))
        .set(session.auth)
        .send({ currentPassword: session.password, newPassword: 'short' });
      expect(weak.status).toBe(422);
    });
  });

  describe('password reset', () => {
    it('resets with a single-use emailed token and responds identically for unknown emails', async () => {
      const { user } = await createTestUser({ role: 'CASHIER' });
      const send = vi.spyOn(notificationService, 'sendPasswordReset').mockResolvedValue();

      const unknown = await request(app)
        .post(api('/auth/forgot-password'))
        .send({ email: 'ghost@example.test' });
      const known = await request(app)
        .post(api('/auth/forgot-password'))
        .send({ email: user.email });
      expect(unknown.status).toBe(200);
      expect(known.status).toBe(200);
      expect(unknown.body.message).toBe(known.body.message);
      expect(send).toHaveBeenCalledTimes(1);

      const resetUrl = new URL(send.mock.calls[0]![0].resetUrl);
      const token = resetUrl.searchParams.get('token')!;
      expect(token.length).toBeGreaterThan(20);

      const reset = await request(app)
        .post(api('/auth/reset-password'))
        .send({ token, newPassword: 'Reset3dPass!' });
      expect(reset.status).toBe(200);
      await login(app, user.email, 'Reset3dPass!');

      const replay = await request(app)
        .post(api('/auth/reset-password'))
        .send({ token, newPassword: 'Another1Pass' });
      expect(replay.status).toBe(400);
      expect(replay.body.error.code).toBe('INVALID_RESET_TOKEN');
    });
  });

  describe('demo accounts', () => {
    it('lists active seeded accounts that still hold their seeded role', async () => {
      const cashier = await createTestUser({ role: 'CASHIER', branchIds: [branchId] });
      await prisma.user.update({ where: { id: cashier.user.id }, data: { username: 'cashier' } });
      // A "manager" username on a cashier account is not a demo account.
      const impostor = await createTestUser({ role: 'CASHIER', branchIds: [branchId] });
      await prisma.user.update({ where: { id: impostor.user.id }, data: { username: 'manager' } });

      const res = await request(app).get(api('/auth/demo-accounts'));
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([
        expect.objectContaining({ username: 'cashier', role: 'CASHIER', password: 'Demo123!' }),
      ]);
    });
  });
});
