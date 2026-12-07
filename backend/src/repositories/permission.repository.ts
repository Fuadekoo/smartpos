import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';

const permissionSelect = { id: true, key: true, module: true, action: true, description: true };

export const permissionRepository = {
  list(filter: { module?: string | undefined }, db: Db = prisma) {
    return db.permission.findMany({
      where: filter.module ? { module: filter.module } : {},
      select: permissionSelect,
      orderBy: [{ module: 'asc' }, { key: 'asc' }],
    });
  },

  findByKeys(keys: readonly string[], db: Db = prisma) {
    return db.permission.findMany({ where: { key: { in: [...keys] } }, select: permissionSelect });
  },
};
