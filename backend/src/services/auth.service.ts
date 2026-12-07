import { randomUUID } from 'node:crypto';
import { env, sampleDataEnabled } from '../config/env.js';
import { DEFAULT_DEMO_PASSWORD, DEMO_ACCOUNTS } from '../constants/demoAccounts.js';
import { logger } from '../config/logger.js';
import { ALL_PERMISSIONS, SYSTEM_ROLES, type PermissionKey } from '../constants/permissions.js';
import {
  passwordResetTokenRepository,
  refreshTokenRepository,
} from '../repositories/token.repository.js';
import { userRepository, type UserAuthRecord } from '../repositories/user.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { consumeDummyCompare, hashPassword, verifyPassword } from '../utils/password.js';
import { afterCommit, withTransaction } from '../utils/transaction.js';
import { realtime } from './realtime.service.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { notificationService } from './notification.service.js';
import { tokenService, type IssuedTokens } from './token.service.js';
import { toUserDto, type UserDto } from './user.service.js';

const INVALID_CREDENTIALS = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email/username or password');

export interface ProfileDto extends UserDto {
  permissions: PermissionKey[];
}

export interface LoginResult extends IssuedTokens {
  user: ProfileDto;
}

export interface DemoAccountDto {
  username: string;
  email: string;
  name: string;
  role: string;
  roleName: string;
  password: string;
}
/** Converts the auth query result into the principal attached to req.user. */
export function buildAuthUser(record: UserAuthRecord): AuthUser {
  const isAdmin = record.role.name === SYSTEM_ROLES.ADMIN;
  const permissions = new Set<PermissionKey>(
    isAdmin
      ? ALL_PERMISSIONS
      : record.role.permissions.map((rp) => rp.permission.key as PermissionKey),
  );
  return {
    id: record.id,
    email: record.email,
    firstName: record.firstName,
    lastName: record.lastName,
    roleId: record.role.id,
    roleName: record.role.name,
    isAdmin,
    permissions,
    // Branch scope stays per-user, so an ADMIN can still be limited to some branches.
    hasAllBranchAccess: record.hasAllBranchAccess,
    branchIds: record.branches.map((b) => b.branchId),
    defaultBranchId: record.defaultBranchId,
    mustChangePassword: record.mustChangePassword,
  };
}

async function loadProfile(userId: string): Promise<ProfileDto> {
  const [record, auth] = await Promise.all([
    userRepository.findPublicById(userId),
    userRepository.findAuthById(userId),
  ]);
  if (!record || !auth) throw AppError.notFound('User');
  const principal = buildAuthUser(auth);
  return { ...toUserDto(record), permissions: [...principal.permissions].sort() };
}

export const authService = {
  getProfile: loadProfile,

  /**
   * Demo accounts for one-click sign-in on the login page. Only while sample
   * data is enabled (SEED_SAMPLE_DATA), and only seeded accounts that still
   * exist, are active and still hold their seeded role.
   */
  async listDemoAccounts(): Promise<DemoAccountDto[]> {
    if (!sampleDataEnabled) return [];
    const found = await userRepository.findActiveByUsernames(DEMO_ACCOUNTS.map((a) => a.username));
    const password = env.SEED_PASSWORD ?? DEFAULT_DEMO_PASSWORD;
    return DEMO_ACCOUNTS.flatMap((def) => {
      const user = found.find((u) => u.username === def.username);
      if (!user || user.role.name !== def.role) return [];
      return [
        {
          username: def.username,
          email: user.email,
          name: `${user.firstName} ${user.lastName}`,
          role: user.role.name,
          roleName: user.role.displayName,
          password,
        },
      ];
    });
  },

  async login(identifier: string, password: string, ctx: RequestContext): Promise<LoginResult> {
    const user = await userRepository.findCredentialsByIdentifier(identifier);

    if (!user) {
      await consumeDummyCompare(password); // equalise timing for unknown accounts
      await auditService.recordSafely(ctx, {
        action: AUDIT_ACTIONS.LOGIN_FAILED,
        entityType: 'User',
        userId: null,
        metadata: { identifier: identifier.slice(0, 255), reason: 'UNKNOWN_ACCOUNT' },
      });
      throw INVALID_CREDENTIALS();
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await auditService.recordSafely(ctx, {
        action: AUDIT_ACTIONS.LOGIN_FAILED,
        entityType: 'User',
        entityId: user.id,
        userId: user.id,
        metadata: { reason: 'ACCOUNT_LOCKED' },
      });
      throw new AppError(
        423,
        'ACCOUNT_LOCKED',
        'Account is temporarily locked due to repeated failed logins. Try again later.',
        { lockedUntil: user.lockedUntil.toISOString() },
      );
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      const attempts = user.failedLoginAttempts + 1;
      const shouldLock = attempts >= env.AUTH_MAX_FAILED_ATTEMPTS;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + env.AUTH_LOCKOUT_MINUTES * 60_000)
        : null;
      await userRepository.recordFailedLogin(user.id, shouldLock ? 0 : attempts, lockedUntil);
      await auditService.recordSafely(ctx, {
        action: shouldLock ? AUDIT_ACTIONS.ACCOUNT_LOCKED : AUDIT_ACTIONS.LOGIN_FAILED,
        entityType: 'User',
        entityId: user.id,
        userId: user.id,
        metadata: { reason: 'INVALID_PASSWORD', attempts },
      });
      throw INVALID_CREDENTIALS();
    }

    // Only reveal the account state after the password has been verified.
    if (!user.isActive) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');
    }

    const auth = await userRepository.findAuthById(user.id);
    if (!auth) throw INVALID_CREDENTIALS();

    const tokens = await withTransaction(async (tx) => {
      await userRepository.recordSuccessfulLogin(user.id, tx);
      afterCommit(tx, () =>
        realtime.userSignedIn({
          id: user.id,
          name: `${auth.firstName} ${auth.lastName}`,
          lastLoginAt: new Date(),
        }),
      );
      const issued = await tokenService.issueTokens(
        tx,
        { id: user.id, roleName: auth.role.name, tokenVersion: auth.tokenVersion },
        ctx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.LOGIN_SUCCESS,
        entityType: 'User',
        entityId: user.id,
        userId: user.id,
      });
      return issued;
    });

    return { ...tokens, user: await loadProfile(user.id) };
  },

  /**
   * Rotates a refresh token. Each token is single-use: presenting an already
   * rotated token means it was stolen or replayed, so the whole token family
   * (every session descended from that login) is revoked.
   */
  async refresh(
    refreshToken: string,
    ctx: RequestContext,
  ): Promise<IssuedTokens & { userId: string }> {
    const payload = tokenService.verifyRefreshToken(refreshToken);
    const stored = await refreshTokenRepository.findByHash(sha256(refreshToken));
    if (!stored || stored.id !== payload.jti || stored.userId !== payload.sub) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token');
    }

    const reuseDetected = async () => {
      await refreshTokenRepository.revokeFamily(stored.familyId, 'reuse_detected');
      await auditService.recordSafely(ctx, {
        action: AUDIT_ACTIONS.TOKEN_REUSE_DETECTED,
        entityType: 'User',
        entityId: stored.userId,
        userId: stored.userId,
        metadata: { familyId: stored.familyId },
      });
      logger.warn('Refresh token reuse detected; session family revoked', {
        userId: stored.userId,
      });
      return new AppError(
        401,
        'REFRESH_TOKEN_REUSED',
        'Session is no longer valid, please log in again',
      );
    };

    if (stored.revokedAt) throw await reuseDetected();
    if (stored.expiresAt <= new Date()) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token');
    }

    const auth = await userRepository.findAuthById(stored.userId);
    if (!auth || !auth.isActive) {
      await refreshTokenRepository.revokeFamily(stored.familyId, 'account_inactive');
      throw new AppError(401, 'ACCOUNT_DISABLED', 'This account has been deactivated');
    }

    const newTokenId = randomUUID();
    let rotated = true;
    const tokens = await withTransaction(async (tx) => {
      rotated = await refreshTokenRepository.revokeIfActive(stored.id, 'rotated', newTokenId, tx);
      if (!rotated) return null; // lost a race with a concurrent use of the same token
      return tokenService.issueTokens(
        tx,
        { id: auth.id, roleName: auth.role.name, tokenVersion: auth.tokenVersion },
        ctx,
        stored.familyId,
        newTokenId,
      );
    });
    if (!rotated || !tokens) throw await reuseDetected();
    return { ...tokens, userId: auth.id };
  },

  /** Revokes the given refresh token. Idempotent: unknown/expired tokens are ignored. */
  async logout(refreshToken: string | undefined, ctx: RequestContext): Promise<void> {
    if (!refreshToken) return;
    const stored = await refreshTokenRepository.findByHash(sha256(refreshToken));
    if (!stored) return;
    const revoked = await refreshTokenRepository.revokeIfActive(stored.id, 'logout', null);
    if (revoked) {
      await auditService.recordSafely(ctx, {
        action: AUDIT_ACTIONS.LOGOUT,
        entityType: 'User',
        entityId: stored.userId,
        userId: stored.userId,
      });
    }
  },

  async logoutAll(user: AuthUser, ctx: RequestContext): Promise<{ revokedSessions: number }> {
    return withTransaction(async (tx) => {
      const result = await refreshTokenRepository.revokeAllForUser(user.id, 'logout_all', tx);
      await userRepository.bumpTokenVersion(user.id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.LOGOUT_ALL,
        entityType: 'User',
        entityId: user.id,
        metadata: { revokedSessions: result.count },
      });
      return { revokedSessions: result.count };
    });
  },

  /**
   * Changes the caller's password, ends every other session and returns a
   * fresh session for the current device.
   */
  async changePassword(
    user: AuthUser,
    currentPassword: string,
    newPassword: string,
    ctx: RequestContext,
  ): Promise<LoginResult> {
    const record = await userRepository.findPasswordHash(user.id);
    if (!record) throw AppError.notFound('User');

    if (!(await verifyPassword(currentPassword, record.passwordHash))) {
      throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
    }
    if (await verifyPassword(newPassword, record.passwordHash)) {
      throw AppError.badRequest('New password must be different from the current password');
    }

    const passwordHash = await hashPassword(newPassword);
    const tokens = await withTransaction(async (tx) => {
      const updated = await userRepository.setPassword(
        user.id,
        passwordHash,
        { mustChangePassword: false },
        tx,
      );
      await refreshTokenRepository.revokeAllForUser(user.id, 'password_changed', tx);
      await passwordResetTokenRepository.invalidateForUser(user.id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PASSWORD_CHANGED,
        entityType: 'User',
        entityId: user.id,
      });
      return tokenService.issueTokens(
        tx,
        { id: user.id, roleName: user.roleName, tokenVersion: updated.tokenVersion },
        ctx,
      );
    });
    return { ...tokens, user: await loadProfile(user.id) };
  },

  /**
   * Starts a self-service reset. Always resolves the same way so the endpoint
   * cannot be used to discover which emails have accounts.
   */
  async forgotPassword(email: string, ctx: RequestContext): Promise<void> {
    const user = await userRepository.findByEmail(email);
    if (!user || !user.isActive) return;

    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + env.PASSWORD_RESET_TOKEN_TTL_MINUTES * 60_000);
    await withTransaction(async (tx) => {
      await passwordResetTokenRepository.invalidateForUser(user.id, tx);
      await passwordResetTokenRepository.create(
        { userId: user.id, tokenHash: sha256(token), expiresAt },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PASSWORD_RESET_REQUESTED,
        entityType: 'User',
        entityId: user.id,
        userId: user.id,
      });
    });

    await notificationService.sendPasswordReset({
      to: user.email,
      firstName: user.firstName,
      resetUrl: notificationService.buildResetUrl(token),
      expiresInMinutes: env.PASSWORD_RESET_TOKEN_TTL_MINUTES,
    });
  },

  async resetPassword(token: string, newPassword: string, ctx: RequestContext): Promise<void> {
    const invalid = () =>
      new AppError(400, 'INVALID_RESET_TOKEN', 'Password reset link is invalid or has expired');

    const stored = await passwordResetTokenRepository.findByHash(sha256(token));
    if (!stored || stored.usedAt || stored.expiresAt <= new Date()) throw invalid();

    const auth = await userRepository.findAuthById(stored.userId);
    if (!auth || !auth.isActive) throw invalid();

    const passwordHash = await hashPassword(newPassword);
    await withTransaction(async (tx) => {
      if (!(await passwordResetTokenRepository.markUsed(stored.id, tx))) throw invalid();
      await userRepository.setPassword(
        stored.userId,
        passwordHash,
        { mustChangePassword: false },
        tx,
      );
      await passwordResetTokenRepository.invalidateForUser(stored.userId, tx);
      await refreshTokenRepository.revokeAllForUser(stored.userId, 'password_reset', tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PASSWORD_RESET_COMPLETED,
        entityType: 'User',
        entityId: stored.userId,
        userId: stored.userId,
      });
    });
  },
};
