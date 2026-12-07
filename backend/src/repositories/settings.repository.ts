import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

const rowWhere = (key: string, branchId: string | null): Prisma.BusinessSettingWhereInput => ({
  key,
  branchId,
});

export const settingsRepository = {
  /** Branch value if present, otherwise the global (branchId = null) value. */
  async find(key: string, branchId?: string | null, db: Db = prisma): Promise<unknown> {
    const rows = await db.businessSetting.findMany({
      where: { key, OR: [{ branchId: null }, ...(branchId ? [{ branchId }] : [])] },
      select: { value: true, branchId: true },
    });
    const branchRow = branchId ? rows.find((r) => r.branchId === branchId) : undefined;
    return (branchRow ?? rows.find((r) => r.branchId === null))?.value;
  },

  findRow(key: string, branchId: string | null, db: Db = prisma) {
    return db.businessSetting.findFirst({
      where: rowWhere(key, branchId),
      select: { id: true, value: true },
    });
  },

  listAll(db: Db = prisma) {
    return db.businessSetting.findMany({
      select: {
        key: true,
        branchId: true,
        value: true,
        updatedAt: true,
        branch: { select: { code: true, name: true } },
      },
      orderBy: [{ key: 'asc' }],
    });
  },

  /**
   * Insert or update. Prisma's upsert cannot target the (branchId, key) unique
   * with a NULL branchId, so this finds the row first (callers hold a transaction).
   */
  async upsert(
    key: string,
    branchId: string | null,
    value: Prisma.InputJsonValue,
    description: string,
    updatedById: string,
    db: Db,
  ) {
    const existing = await db.businessSetting.findFirst({
      where: rowWhere(key, branchId),
      select: { id: true },
    });
    if (existing) {
      await db.businessSetting.update({ where: { id: existing.id }, data: { value, updatedById } });
    } else {
      await db.businessSetting.create({ data: { key, branchId, value, description, updatedById } });
    }
  },

  async remove(key: string, branchId: string | null, db: Db): Promise<boolean> {
    const result = await db.businessSetting.deleteMany({ where: rowWhere(key, branchId) });
    return result.count > 0;
  },
};
