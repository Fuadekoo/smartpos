import { fuzzyWhere } from '../utils/fuzzySearch.js';
import { SYSTEM_ROLES, type PermissionKey } from '../constants/permissions.js';
import type { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { roleRepository } from '../repositories/role.repository.js';
import { refreshTokenRepository } from '../repositories/token.repository.js';
import { userRepository, type UserPublicRecord } from '../repositories/user.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import type { PaginationMeta } from '../utils/apiResponse.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { hashPassword } from '../utils/password.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateUserInput,
  ListUsersQuery,
  UpdateUserInput,
} from '../validators/user.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { realtime } from './realtime.service.js';

export interface UserDto {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  username: string | null;
  phone: string | null;
  isActive: boolean;
  hasAllBranchAccess: boolean;
  defaultBranchId: string | null;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  deactivatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  role: { id: string; name: string; displayName: string };
  branches: Array<{ id: string; code: string; name: string }>;
  /** Connected right now (real-time socket open). */
  isOnline: boolean;
  /** When the user was last connected, if they went offline since the API started. */
  lastSeenAt: Date | null;
}

export function toUserDto(user: UserPublicRecord): UserDto {
  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName: `${user.firstName} ${user.lastName}`,
    email: user.email,
    username: user.username,
    phone: user.phone,
    isActive: user.isActive,
    hasAllBranchAccess: user.hasAllBranchAccess,
    defaultBranchId: user.defaultBranchId,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt,
    deactivatedAt: user.deactivatedAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    role: user.role,
    branches: user.branches.map((b) => b.branch),
    isOnline: realtime.isOnline(user.id),
    lastSeenAt: realtime.lastSeenAt(user.id),
  };
}

/** Snapshot of fields worth auditing (no secrets). */
function auditSnapshot(user: UserDto): Prisma.InputJsonValue {
  return {
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    username: user.username,
    phone: user.phone,
    role: user.role.name,
    isActive: user.isActive,
    hasAllBranchAccess: user.hasAllBranchAccess,
    defaultBranchId: user.defaultBranchId,
    branchIds: user.branches.map((b) => b.id),
  };
}

const forbidden = (message: string) => AppError.forbidden(message);

/** Throws unless `actor` may view/manage `target` based on branch membership. */
function assertCanSeeUser(actor: AuthUser, target: UserPublicRecord): void {
  if (actor.hasAllBranchAccess) return;
  const shared = target.branches.some((b) => actor.branchIds.includes(b.branch.id));
  if (!shared || target.hasAllBranchAccess) throw AppError.notFound('User');
}

/** Only an administrator may manage an administrator account. */
function assertCanManageUser(actor: AuthUser, target: UserPublicRecord): void {
  assertCanSeeUser(actor, target);
  if (target.role.name === SYSTEM_ROLES.ADMIN && !actor.isAdmin) {
    throw forbidden('Only an administrator can modify an administrator account');
  }
}

/**
 * Prevents privilege escalation: a user can only assign a role whose
 * permissions they themselves hold.
 */
async function assertCanAssignRole(actor: AuthUser, roleId: string) {
  const role = await roleRepository.findById(roleId);
  if (!role) throw AppError.unprocessable('INVALID_ROLE', 'Role does not exist');
  if (actor.isAdmin) return role;
  const missing = role.permissions
    .map((rp) => rp.permission.key as PermissionKey)
    .filter((key) => !actor.permissions.has(key));
  if (missing.length) {
    throw new AppError(
      403,
      'PRIVILEGE_ESCALATION',
      'You cannot assign a role with permissions you do not have',
      { missingPermissions: missing },
    );
  }
  // Even a custom role holding every permission may not hand out ADMIN.
  if (role.name === SYSTEM_ROLES.ADMIN) {
    throw forbidden('Only an administrator can assign the ADMIN role');
  }
  return role;
}

async function assertBranchAssignment(
  actor: AuthUser,
  hasAllBranchAccess: boolean,
  branchIds: string[],
  defaultBranchId: string | null | undefined,
): Promise<void> {
  if (hasAllBranchAccess && !actor.hasAllBranchAccess) {
    throw forbidden('You cannot grant access to all branches');
  }
  const outside = branchIds.filter(
    (id) => !actor.hasAllBranchAccess && !actor.branchIds.includes(id),
  );
  if (outside.length) {
    throw new AppError(
      403,
      'BRANCH_ACCESS_DENIED',
      'You cannot assign branches you do not have access to',
      {
        branchIds: outside,
      },
    );
  }
  const unique = [...new Set(branchIds)];
  if (unique.length) {
    const found = await branchRepository.findActiveByIds(unique);
    if (found.length !== unique.length) {
      const foundIds = new Set(found.map((b) => b.id));
      throw AppError.unprocessable(
        'INVALID_BRANCH',
        'One or more branches do not exist or are inactive',
        {
          branchIds: unique.filter((id) => !foundIds.has(id)),
        },
      );
    }
  }
  if (defaultBranchId && !hasAllBranchAccess && !unique.includes(defaultBranchId)) {
    throw AppError.unprocessable(
      'INVALID_DEFAULT_BRANCH',
      'Default branch must be one of the assigned branches',
    );
  }
  if (defaultBranchId && hasAllBranchAccess) {
    const found = await branchRepository.findActiveByIds([defaultBranchId]);
    if (!found.length) {
      throw AppError.unprocessable(
        'INVALID_DEFAULT_BRANCH',
        'Default branch does not exist or is inactive',
      );
    }
  }
}

async function loadManageable(actor: AuthUser, id: string): Promise<UserPublicRecord> {
  const target = await userRepository.findPublicById(id);
  if (!target) throw AppError.notFound('User');
  assertCanManageUser(actor, target);
  return target;
}

export const userService = {
  async list(
    query: ListUsersQuery,
    actor: AuthUser,
  ): Promise<{ items: UserDto[]; pagination: PaginationMeta }> {
    const and: Prisma.UserWhereInput[] = [];
    if (query.search) {
      and.push({
        OR: [
          { firstName: { contains: query.search, mode: 'insensitive' } },
          { lastName: { contains: query.search, mode: 'insensitive' } },
          { email: { contains: query.search, mode: 'insensitive' } },
          { username: { contains: query.search, mode: 'insensitive' } },
          ...(await fuzzyWhere('users', query.search)),
        ],
      });
    }
    if (query.roleId) and.push({ roleId: query.roleId });
    if (query.isActive !== undefined) and.push({ isActive: query.isActive });
    if (query.branchId) and.push({ branches: { some: { branchId: query.branchId } } });
    if (!actor.hasAllBranchAccess) {
      and.push({
        hasAllBranchAccess: false,
        branches: { some: { branchId: { in: [...actor.branchIds] } } },
      });
    }

    const { items, total } = await userRepository.list({
      where: and.length ? { AND: and } : {},
      orderBy: { [query.sortBy]: query.sortOrder },
      ...toSkipTake(query),
    });
    return { items: items.map(toUserDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string, actor: AuthUser): Promise<UserDto> {
    const user = await userRepository.findPublicById(id);
    if (!user) throw AppError.notFound('User');
    assertCanSeeUser(actor, user);
    return toUserDto(user);
  },

  async create(input: CreateUserInput, actor: AuthUser, ctx: RequestContext): Promise<UserDto> {
    await assertCanAssignRole(actor, input.roleId);
    await assertBranchAssignment(
      actor,
      input.hasAllBranchAccess,
      input.branchIds,
      input.defaultBranchId,
    );

    const passwordHash = await hashPassword(input.password);
    const created = await withTransaction(async (tx) => {
      const user = await userRepository.create(
        {
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email,
          username: input.username ?? null,
          phone: input.phone ?? null,
          passwordHash,
          passwordChangedAt: new Date(),
          roleId: input.roleId,
          hasAllBranchAccess: input.hasAllBranchAccess,
          defaultBranchId:
            input.defaultBranchId ??
            (input.branchIds.length === 1 ? input.branchIds[0] : null) ??
            null,
          mustChangePassword: input.mustChangePassword,
        },
        tx,
      );
      await userRepository.replaceBranches(user.id, [...new Set(input.branchIds)], tx);
      const full = await userRepository.findPublicById(user.id, tx);
      if (!full) throw AppError.notFound('User');
      const dto = toUserDto(full);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.USER_CREATED,
        entityType: 'User',
        entityId: dto.id,
        newValues: auditSnapshot(dto),
      });
      return dto;
    });
    return created;
  },

  async update(
    id: string,
    input: UpdateUserInput,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<UserDto> {
    const target = await loadManageable(actor, id);
    const before = toUserDto(target);

    if (input.roleId && input.roleId !== target.role.id) {
      if (id === actor.id) throw forbidden('You cannot change your own role');
      await assertCanAssignRole(actor, input.roleId);
      if (
        target.role.name === SYSTEM_ROLES.ADMIN &&
        (await userRepository.countActiveInRole(SYSTEM_ROLES.ADMIN)) <= 1
      ) {
        throw AppError.unprocessable(
          'LAST_ADMIN',
          'Cannot change the role of the last administrator',
        );
      }
    }

    const branchesChanging =
      input.branchIds !== undefined ||
      input.hasAllBranchAccess !== undefined ||
      input.defaultBranchId !== undefined;
    const hasAll = input.hasAllBranchAccess ?? target.hasAllBranchAccess;
    const branchIds = input.branchIds ?? before.branches.map((b) => b.id);
    const defaultBranchId =
      input.defaultBranchId === undefined ? target.defaultBranchId : input.defaultBranchId;
    if (branchesChanging) {
      if (id === actor.id && !actor.isAdmin) {
        throw forbidden('You cannot change your own branch access');
      }
      await assertBranchAssignment(actor, hasAll, branchIds, defaultBranchId);
    }

    return withTransaction(async (tx) => {
      const data: Prisma.UserUncheckedUpdateInput = {};
      if (input.firstName !== undefined) data.firstName = input.firstName;
      if (input.lastName !== undefined) data.lastName = input.lastName;
      if (input.email !== undefined) data.email = input.email;
      if (input.username !== undefined) data.username = input.username;
      if (input.phone !== undefined) data.phone = input.phone;
      if (input.roleId !== undefined) data.roleId = input.roleId;
      if (branchesChanging) {
        data.hasAllBranchAccess = hasAll;
        data.defaultBranchId = defaultBranchId;
      }
      await userRepository.update(id, data, tx);
      if (input.branchIds !== undefined) {
        await userRepository.replaceBranches(id, [...new Set(input.branchIds)], tx);
      }
      const full = await userRepository.findPublicById(id, tx);
      if (!full) throw AppError.notFound('User');
      const after = toUserDto(full);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.USER_UPDATED,
        entityType: 'User',
        entityId: id,
        oldValues: auditSnapshot(before),
        newValues: auditSnapshot(after),
      });
      return after;
    });
  },

  async setActive(
    id: string,
    isActive: boolean,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<UserDto> {
    const target = await loadManageable(actor, id);
    if (!isActive && id === actor.id) throw forbidden('You cannot deactivate your own account');
    if (target.isActive === isActive) return toUserDto(target);

    if (
      !isActive &&
      target.role.name === SYSTEM_ROLES.ADMIN &&
      (await userRepository.countActiveInRole(SYSTEM_ROLES.ADMIN)) <= 1
    ) {
      throw AppError.unprocessable('LAST_ADMIN', 'Cannot deactivate the last administrator');
    }

    return withTransaction(async (tx) => {
      const updated = await userRepository.update(
        id,
        isActive
          ? { isActive: true, deactivatedAt: null, failedLoginAttempts: 0, lockedUntil: null }
          : { isActive: false, deactivatedAt: new Date() },
        tx,
      );
      if (!isActive) {
        await refreshTokenRepository.revokeAllForUser(id, 'account_deactivated', tx);
        await userRepository.bumpTokenVersion(id, tx);
      }
      await auditService.record(tx, ctx, {
        action: isActive ? AUDIT_ACTIONS.USER_ACTIVATED : AUDIT_ACTIONS.USER_DEACTIVATED,
        entityType: 'User',
        entityId: id,
      });
      return toUserDto(updated);
    });
  },

  /** Sets a temporary password; the user must change it at next login. */
  async adminResetPassword(
    id: string,
    newPassword: string,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<void> {
    await loadManageable(actor, id);
    if (id === actor.id) {
      throw AppError.badRequest('Use the change-password endpoint for your own account');
    }
    const passwordHash = await hashPassword(newPassword);
    await withTransaction(async (tx) => {
      await userRepository.setPassword(id, passwordHash, { mustChangePassword: true }, tx);
      await refreshTokenRepository.revokeAllForUser(id, 'admin_password_reset', tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.USER_PASSWORD_RESET_BY_ADMIN,
        entityType: 'User',
        entityId: id,
      });
    });
  },
};
