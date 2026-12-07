import { fuzzyWhere } from '../utils/fuzzySearch.js';
import { ALL_PERMISSIONS, SYSTEM_ROLES, type PermissionKey } from '../constants/permissions.js';
import { permissionRepository } from '../repositories/permission.repository.js';
import { roleRepository, type RoleRecord } from '../repositories/role.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import type { PaginationMeta } from '../utils/apiResponse.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateRoleInput,
  ListRolesQuery,
  UpdateRoleInput,
} from '../validators/role.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';

export interface RoleDto {
  id: string;
  name: string;
  displayName: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: string[];
  createdAt: Date;
  updatedAt: Date;
}

export function toRoleDto(role: RoleRecord): RoleDto {
  return {
    id: role.id,
    name: role.name,
    displayName: role.displayName,
    description: role.description,
    isSystem: role.isSystem,
    userCount: role._count.users,
    // ADMIN implicitly holds every permission, including future ones.
    permissions:
      role.name === SYSTEM_ROLES.ADMIN
        ? [...ALL_PERMISSIONS].sort()
        : role.permissions.map((rp) => rp.permission.key),
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  };
}

/** A user may only grant permissions they hold themselves. */
function assertCanGrant(actor: AuthUser, keys: readonly PermissionKey[]): void {
  if (actor.isAdmin) return;
  const missing = keys.filter((key) => !actor.permissions.has(key));
  if (missing.length) {
    throw new AppError(
      403,
      'PRIVILEGE_ESCALATION',
      'You cannot grant permissions you do not have',
      { missingPermissions: missing },
    );
  }
}

async function resolvePermissionIds(keys: readonly PermissionKey[]): Promise<string[]> {
  const unique = [...new Set(keys)];
  const found = await permissionRepository.findByKeys(unique);
  if (found.length !== unique.length) {
    const foundKeys = new Set(found.map((p) => p.key));
    throw AppError.unprocessable(
      'PERMISSIONS_NOT_SEEDED',
      'Some permissions are not present in the database; run the seed',
      { missing: unique.filter((k) => !foundKeys.has(k)) },
    );
  }
  return found.map((p) => p.id);
}

async function loadRole(id: string): Promise<RoleRecord> {
  const role = await roleRepository.findById(id);
  if (!role) throw AppError.notFound('Role');
  return role;
}

export const roleService = {
  async list(query: ListRolesQuery): Promise<{ items: RoleDto[]; pagination: PaginationMeta }> {
    const where = query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' as const } },
            { displayName: { contains: query.search, mode: 'insensitive' as const } },
            ...(await fuzzyWhere('roles', query.search)),
          ],
        }
      : {};
    const { items, total } = await roleRepository.list({
      where,
      orderBy: { [query.sortBy]: query.sortOrder },
      ...toSkipTake(query),
    });
    return { items: items.map(toRoleDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string): Promise<RoleDto> {
    return toRoleDto(await loadRole(id));
  },

  async create(input: CreateRoleInput, actor: AuthUser, ctx: RequestContext): Promise<RoleDto> {
    assertCanGrant(actor, input.permissions);
    const permissionIds = await resolvePermissionIds(input.permissions);
    return withTransaction(async (tx) => {
      const role = await roleRepository.create(
        {
          name: input.name,
          displayName: input.displayName,
          description: input.description ?? null,
          isSystem: false,
        },
        tx,
      );
      await roleRepository.replacePermissions(role.id, permissionIds, tx);
      const full = await roleRepository.findById(role.id, tx);
      if (!full) throw AppError.notFound('Role');
      const dto = toRoleDto(full);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.ROLE_CREATED,
        entityType: 'Role',
        entityId: dto.id,
        newValues: { name: dto.name, displayName: dto.displayName, permissions: dto.permissions },
      });
      return dto;
    });
  },

  async update(
    id: string,
    input: UpdateRoleInput,
    _actor: AuthUser,
    ctx: RequestContext,
  ): Promise<RoleDto> {
    const role = await loadRole(id);
    if (role.isSystem && input.name !== undefined && input.name !== role.name) {
      throw AppError.unprocessable('SYSTEM_ROLE', 'System roles cannot be renamed');
    }
    return withTransaction(async (tx) => {
      const updated = await roleRepository.update(
        id,
        {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.ROLE_UPDATED,
        entityType: 'Role',
        entityId: id,
        oldValues: {
          name: role.name,
          displayName: role.displayName,
          description: role.description,
        },
        newValues: {
          name: updated.name,
          displayName: updated.displayName,
          description: updated.description,
        },
      });
      return toRoleDto(updated);
    });
  },

  async setPermissions(
    id: string,
    keys: PermissionKey[],
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<RoleDto> {
    const role = await loadRole(id);
    if (role.name === SYSTEM_ROLES.ADMIN) {
      throw AppError.unprocessable('SYSTEM_ROLE', 'ADMIN always has every permission');
    }
    if (role.id === actor.roleId && !actor.isAdmin) {
      throw AppError.forbidden('You cannot change the permissions of your own role');
    }

    const current = role.permissions.map((rp) => rp.permission.key as PermissionKey);
    const added = keys.filter((key) => !current.includes(key));
    const removed = current.filter((key) => !keys.includes(key));
    // Granting new permissions requires holding them; removing requires holding them too,
    // so a limited admin cannot strip powers they do not understand/own.
    assertCanGrant(actor, [...added, ...removed]);

    const permissionIds = await resolvePermissionIds(keys);
    return withTransaction(async (tx) => {
      await roleRepository.replacePermissions(id, permissionIds, tx);
      const full = await roleRepository.findById(id, tx);
      if (!full) throw AppError.notFound('Role');
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.ROLE_PERMISSIONS_UPDATED,
        entityType: 'Role',
        entityId: id,
        oldValues: { permissions: current },
        newValues: { permissions: keys },
        metadata: { added, removed },
      });
      return toRoleDto(full);
    });
  },

  async delete(id: string, ctx: RequestContext): Promise<void> {
    const role = await loadRole(id);
    if (role.isSystem)
      throw AppError.unprocessable('SYSTEM_ROLE', 'System roles cannot be deleted');
    if (role._count.users > 0) {
      throw AppError.conflict('Role is assigned to users; reassign them first', {
        userCount: role._count.users,
      });
    }
    await withTransaction(async (tx) => {
      await roleRepository.delete(id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.ROLE_DELETED,
        entityType: 'Role',
        entityId: id,
        oldValues: { name: role.name, permissions: toRoleDto(role).permissions },
      });
    });
  },
};
