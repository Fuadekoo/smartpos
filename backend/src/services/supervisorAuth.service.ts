/**
 * Supervisor override: lets a cashier perform a protected action (cancel,
 * refund) when a supervisor enters their credentials at the till. The
 * supervisor must be active, hold the permission and have access to the branch.
 */
import { env } from '../config/env.js';
import type { PermissionKey } from '../constants/permissions.js';
import { userRepository } from '../repositories/user.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { canAccessBranch } from '../utils/branchAccess.js';
import { verifyPassword } from '../utils/password.js';
import { auditService } from './audit.service.js';
import { buildAuthUser } from './auth.service.js';

export interface SupervisorCredentials {
  identifier: string;
  password: string;
}

const denied = () =>
  new AppError(
    403,
    'AUTHORIZATION_REQUIRED',
    'A supervisor with the required permission must authorize this action',
  );

export const supervisorAuthService = {
  /**
   * Returns the id of the user authorizing `permission` for this action:
   * the actor themselves if they hold it, otherwise the verified supervisor.
   */
  async authorize(
    actor: AuthUser,
    permission: PermissionKey,
    branchId: string,
    credentials: SupervisorCredentials | undefined,
    ctx: RequestContext,
    action: string,
  ): Promise<string> {
    if (actor.isAdmin || actor.permissions.has(permission)) return actor.id;
    if (!credentials) throw denied();

    const record = await userRepository.findCredentialsByIdentifier(credentials.identifier);
    const locked = Boolean(record?.lockedUntil && record.lockedUntil > new Date());
    const valid =
      record && !locked ? await verifyPassword(credentials.password, record.passwordHash) : false;
    if (record && !locked && !valid) {
      // Same lockout policy as login, so the till cannot be used to guess supervisor passwords.
      const attempts = record.failedLoginAttempts + 1;
      const lock = attempts >= env.AUTH_MAX_FAILED_ATTEMPTS;
      await userRepository.recordFailedLogin(
        record.id,
        lock ? 0 : attempts,
        lock ? new Date(Date.now() + env.AUTH_LOCKOUT_MINUTES * 60_000) : null,
      );
    }
    const supervisor = record && valid ? await userRepository.findAuthById(record.id) : null;
    const principal = supervisor?.isActive ? buildAuthUser(supervisor) : null;
    const allowed =
      principal &&
      principal.id !== actor.id &&
      (principal.isAdmin || principal.permissions.has(permission)) &&
      canAccessBranch(principal, branchId);

    await auditService.recordSafely(ctx, {
      action: allowed ? 'SUPERVISOR_OVERRIDE' : 'SUPERVISOR_OVERRIDE_FAILED',
      entityType: 'User',
      entityId: principal?.id ?? null,
      branchId,
      metadata: { requestedBy: actor.id, permission, action },
    });
    if (!allowed) throw denied();
    return principal.id;
  },
};
