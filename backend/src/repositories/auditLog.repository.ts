import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const auditLogSelect = {
  id: true,
  action: true,
  entityType: true,
  entityId: true,
  oldValues: true,
  newValues: true,
  metadata: true,
  ipAddress: true,
  userAgent: true,
  requestId: true,
  createdAt: true,
  user: { select: { id: true, firstName: true, lastName: true, email: true } },
  branch: { select: { id: true, code: true } },
} satisfies Prisma.AuditLogSelect;

export type AuditLogRecord = Prisma.AuditLogGetPayload<{ select: typeof auditLogSelect }>;

export const auditLogRepository = {
  create(data: Prisma.AuditLogUncheckedCreateInput, db: Db = prisma) {
    return db.auditLog.create({ data, select: { id: true } });
  },

  async list(
    params: {
      where: Prisma.AuditLogWhereInput;
      skip: number;
      take: number;
      sortOrder: 'asc' | 'desc';
    },
    db: Db = prisma,
  ): Promise<{ items: AuditLogRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.auditLog.findMany({
        where: params.where,
        select: auditLogSelect,
        orderBy: [{ createdAt: params.sortOrder }, { id: params.sortOrder }],
        skip: params.skip,
        take: params.take,
      }),
      db.auditLog.count({ where: params.where }),
    ]);
    return { items, total };
  },

  findById(id: string, db: Db = prisma) {
    return db.auditLog.findUnique({ where: { id }, select: { ...auditLogSelect, branchId: true } });
  },

  distinctActions(db: Db = prisma) {
    return db.auditLog.findMany({
      distinct: ['action'],
      select: { action: true },
      orderBy: { action: 'asc' },
    });
  },
};
