import type { DbClient } from '../../src/config/database.js';
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLES,
  describePermission,
  LEGACY_SUPER_ADMIN_ROLE,
  SYSTEM_ROLES,
  type SystemRoleName,
} from '../../src/constants/permissions.js';

/**
 * Upserts every permission and the five system roles.
 * - New permissions are always added.
 * - ADMIN is always synced to every permission.
 * - Other system roles get their default grants only when first created, so
 *   later customisations by administrators are never overwritten.
 * - The former SUPER_ADMIN role is removed; its users become ADMIN.
 */
export async function seedRbac(
  db: DbClient,
): Promise<{ created: string[]; migratedLegacyUsers: number }> {
  for (const key of ALL_PERMISSIONS) {
    const { module, action, description } = describePermission(key);
    await db.permission.upsert({
      where: { key },
      update: { module, action, description },
      create: { key, module, action, description },
    });
  }
  const permissions = await db.permission.findMany({ select: { id: true, key: true } });
  const idByKey = new Map(permissions.map((p) => [p.key, p.id]));

  const created: string[] = [];
  const roleIds = new Map<SystemRoleName, string>();
  for (const [name, def] of Object.entries(DEFAULT_ROLES) as Array<
    [SystemRoleName, (typeof DEFAULT_ROLES)[SystemRoleName]]
  >) {
    const existing = await db.role.findUnique({ where: { name }, select: { id: true } });
    const role = await db.role.upsert({
      where: { name },
      update: { isSystem: true },
      create: { name, displayName: def.displayName, description: def.description, isSystem: true },
      select: { id: true },
    });
    roleIds.set(name, role.id);

    if (!existing || name === SYSTEM_ROLES.ADMIN) {
      if (!existing) created.push(name);
      await db.rolePermission.createMany({
        data: def.permissions.map((key) => ({ roleId: role.id, permissionId: idByKey.get(key)! })),
        skipDuplicates: true,
      });
    }
  }

  const migratedLegacyUsers = await removeLegacySuperAdmin(db, roleIds.get(SYSTEM_ROLES.ADMIN)!);
  return { created, migratedLegacyUsers };
}

/** Moves users of the old SUPER_ADMIN role to ADMIN, then deletes that role. */
async function removeLegacySuperAdmin(db: DbClient, adminRoleId: string): Promise<number> {
  const legacy = await db.role.findUnique({
    where: { name: LEGACY_SUPER_ADMIN_ROLE },
    select: { id: true },
  });
  if (!legacy) return 0;
  const { count } = await db.user.updateMany({
    where: { roleId: legacy.id },
    data: { roleId: adminRoleId },
  });
  await db.role.delete({ where: { id: legacy.id } }); // role_permissions cascade
  return count;
}
