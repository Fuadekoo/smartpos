import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const roleSelect = {
  id: true,
  name: true,
  displayName: true,
  description: true,
  isSystem: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { users: true } },
  permissions: {
    select: { permission: { select: { id: true, key: true, module: true, action: true } } },
    orderBy: { permission: { key: 'asc' } },
  },
} satisfies Prisma.RoleSelect;

export type RoleRecord = Prisma.RoleGetPayload<{ select: typeof roleSelect }>;

export const roleRepository = {
  findById(id: string, db: Db = prisma): Promise<RoleRecord | null> {
    return db.role.findUnique({ where: { id }, select: roleSelect });
  },

  findByName(name: string, db: Db = prisma) {
    return db.role.findUnique({ where: { name }, select: { id: true, name: true } });
  },

  async list(
    params: {
      where: Prisma.RoleWhereInput;
      orderBy: Prisma.RoleOrderByWithRelationInput;
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: RoleRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.role.findMany({ ...params, select: roleSelect }),
      db.role.count({ where: params.where }),
    ]);
    return { items, total };
  },

  create(data: Prisma.RoleCreateInput, db: Db = prisma) {
    return db.role.create({ data, select: roleSelect });
  },

  update(id: string, data: Prisma.RoleUpdateInput, db: Db = prisma) {
    return db.role.update({ where: { id }, data, select: roleSelect });
  },

  delete(id: string, db: Db = prisma) {
    return db.role.delete({ where: { id }, select: { id: true } });
  },

  async replacePermissions(roleId: string, permissionIds: string[], db: Db) {
    await db.rolePermission.deleteMany({ where: { roleId } });
    if (permissionIds.length) {
      await db.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({ roleId, permissionId })),
        skipDuplicates: true,
      });
    }
  },
};
