import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const expenseSelect = {
  id: true,
  expenseNumber: true,
  branchId: true,
  amount: true,
  taxAmount: true,
  paymentMethod: true,
  reference: true,
  payee: true,
  description: true,
  expenseDate: true,
  receiptUrl: true,
  cashShiftId: true,
  isVoided: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  branch: { select: { id: true, code: true } },
  category: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.ExpenseSelect;

export type ExpenseRecord = Prisma.ExpenseGetPayload<{ select: typeof expenseSelect }>;

export const expenseRepository = {
  findById(id: string, db: Db = prisma): Promise<ExpenseRecord | null> {
    return db.expense.findUnique({ where: { id }, select: expenseSelect });
  },

  async lock(tx: TxClient, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; isVoided: boolean; branchId: string }>>`
      SELECT "id", "isVoided", "branchId" FROM "expenses" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  },

  async list(
    params: {
      where: Prisma.ExpenseWhereInput;
      orderBy: Prisma.ExpenseOrderByWithRelationInput[];
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ) {
    const [items, total, totals] = await Promise.all([
      db.expense.findMany({ ...params, select: expenseSelect }),
      db.expense.count({ where: params.where }),
      db.expense.aggregate({ where: params.where, _sum: { amount: true, taxAmount: true } }),
    ]);
    return { items, total, sumAmount: totals._sum.amount, sumTax: totals._sum.taxAmount };
  },

  create(data: Prisma.ExpenseUncheckedCreateInput, tx: TxClient) {
    return tx.expense.create({ data, select: { id: true } });
  },

  update(id: string, data: Prisma.ExpenseUncheckedUpdateInput, db: Db = prisma) {
    return db.expense.update({ where: { id }, data, select: expenseSelect });
  },
};

export const expenseCategoryRepository = {
  list(filter: { isActive?: boolean | undefined }, db: Db = prisma) {
    return db.expenseCategory.findMany({
      where: filter.isActive === undefined ? {} : { isActive: filter.isActive },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        description: true,
        isActive: true,
        _count: { select: { expenses: true } },
      },
    });
  },
  findById: (id: string, db: Db = prisma) =>
    db.expenseCategory.findUnique({
      where: { id },
      select: { id: true, name: true, isActive: true, _count: { select: { expenses: true } } },
    }),
  create: (data: Prisma.ExpenseCategoryCreateInput, db: Db = prisma) =>
    db.expenseCategory.create({
      data,
      select: { id: true, name: true, description: true, isActive: true },
    }),
  update: (id: string, data: Prisma.ExpenseCategoryUpdateInput, db: Db = prisma) =>
    db.expenseCategory.update({
      where: { id },
      data,
      select: { id: true, name: true, description: true, isActive: true },
    }),
  delete: (id: string, db: Db = prisma) =>
    db.expenseCategory.delete({ where: { id }, select: { id: true } }),
};
