import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const branchSelect = {
  id: true,
  code: true,
  name: true,
  address: true,
  city: true,
  region: true,
  phone: true,
  email: true,
  tinNumber: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  manager: { select: { id: true, firstName: true, lastName: true, email: true } },
  _count: { select: { users: true } },
} satisfies Prisma.BranchSelect;

export type BranchRecord = Prisma.BranchGetPayload<{ select: typeof branchSelect }>;

export const branchRepository = {
  findActiveByIds(ids: readonly string[], db: Db = prisma) {
    return db.branch.findMany({
      where: { id: { in: [...ids] }, isActive: true },
      select: { id: true },
    });
  },

  findById(id: string, db: Db = prisma): Promise<BranchRecord | null> {
    return db.branch.findUnique({ where: { id }, select: branchSelect });
  },

  async list(
    params: {
      where: Prisma.BranchWhereInput;
      orderBy: Prisma.BranchOrderByWithRelationInput;
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: BranchRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.branch.findMany({ ...params, select: branchSelect }),
      db.branch.count({ where: params.where }),
    ]);
    return { items, total };
  },

  create(data: Prisma.BranchUncheckedCreateInput, db: Db = prisma) {
    return db.branch.create({ data, select: branchSelect });
  },

  update(id: string, data: Prisma.BranchUncheckedUpdateInput, db: Db = prisma) {
    return db.branch.update({ where: { id }, data, select: branchSelect });
  },

  /** Minimal branch info for operations (document numbers, active check). */
  findBasic(id: string, db: Db = prisma) {
    return db.branch.findUnique({
      where: { id },
      select: { id: true, code: true, name: true, isActive: true },
    });
  },

  /** Branch details printed on receipts. */
  findReceiptInfo(id: string, db: Db = prisma) {
    return db.branch.findUnique({
      where: { id },
      select: { id: true, code: true, name: true, address: true, phone: true, tinNumber: true },
    });
  },

  async activeIds(db: Db = prisma): Promise<string[]> {
    return (await db.branch.findMany({ where: { isActive: true }, select: { id: true } })).map(
      (b) => b.id,
    );
  },

  countActive(db: Db = prisma) {
    return db.branch.count({ where: { isActive: true } });
  },

  countOpenShifts(branchId: string, db: Db = prisma) {
    return db.cashShift.count({ where: { branchId, status: 'OPEN' } });
  },

  /** Ensures a branch manager can access the branch they manage. */
  async grantAccess(userId: string, branchId: string, db: Db = prisma) {
    await db.userBranch.upsert({
      where: { userId_branchId: { userId, branchId } },
      update: {},
      create: { userId, branchId },
    });
  },
};
