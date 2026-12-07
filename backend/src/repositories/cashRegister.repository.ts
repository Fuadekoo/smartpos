import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

const person = { select: { id: true, firstName: true, lastName: true } } as const;

export const registerSelect = {
  id: true,
  code: true,
  name: true,
  description: true,
  isActive: true,
  branchId: true,
  branch: { select: { id: true, code: true, name: true } },
  shifts: {
    where: { status: 'OPEN' },
    select: { id: true, shiftNumber: true, openedAt: true, cashier: person },
    take: 1,
  },
} satisfies Prisma.CashRegisterSelect;

export type RegisterRecord = Prisma.CashRegisterGetPayload<{ select: typeof registerSelect }>;

export const shiftSelect = {
  id: true,
  shiftNumber: true,
  status: true,
  branchId: true,
  cashierId: true,
  openingBalance: true,
  expectedCash: true,
  actualCash: true,
  difference: true,
  openingNote: true,
  closingNote: true,
  openedAt: true,
  closedAt: true,
  cashRegister: { select: { id: true, code: true, name: true } },
  branch: { select: { id: true, code: true } },
  cashier: person,
  closedBy: person,
} satisfies Prisma.CashShiftSelect;

export type ShiftRecord = Prisma.CashShiftGetPayload<{ select: typeof shiftSelect }>;

export const cashRegisterRepository = {
  findById: (id: string, db: Db = prisma): Promise<RegisterRecord | null> =>
    db.cashRegister.findUnique({ where: { id }, select: registerSelect }),
  list: (where: Prisma.CashRegisterWhereInput, db: Db = prisma) =>
    db.cashRegister.findMany({
      where,
      select: registerSelect,
      orderBy: [{ branch: { name: 'asc' } }, { code: 'asc' }],
    }),
  create: (data: Prisma.CashRegisterUncheckedCreateInput, db: Db = prisma) =>
    db.cashRegister.create({ data, select: registerSelect }),
  update: (id: string, data: Prisma.CashRegisterUncheckedUpdateInput, db: Db = prisma) =>
    db.cashRegister.update({ where: { id }, data, select: registerSelect }),

  // --- Shifts ---------------------------------------------------------------
  findShift: (id: string, db: Db = prisma): Promise<ShiftRecord | null> =>
    db.cashShift.findUnique({ where: { id }, select: shiftSelect }),
  findOpenShiftForUser: (cashierId: string, db: Db = prisma) =>
    db.cashShift.findFirst({ where: { cashierId, status: 'OPEN' }, select: shiftSelect }),
  findOpenShiftForRegister: (cashRegisterId: string, db: Db = prisma) =>
    db.cashShift.findFirst({
      where: { cashRegisterId, status: 'OPEN' },
      select: { id: true, shiftNumber: true },
    }),
  async listShifts(
    params: {
      where: Prisma.CashShiftWhereInput;
      skip: number;
      take: number;
      sortOrder: 'asc' | 'desc';
    },
    db: Db = prisma,
  ) {
    const [items, total] = await Promise.all([
      db.cashShift.findMany({
        where: params.where,
        select: shiftSelect,
        orderBy: [{ openedAt: params.sortOrder }, { id: 'asc' }],
        skip: params.skip,
        take: params.take,
      }),
      db.cashShift.count({ where: params.where }),
    ]);
    return { items, total };
  },
  createShift: (data: Prisma.CashShiftUncheckedCreateInput, tx: TxClient) =>
    tx.cashShift.create({ data, select: { id: true } }),
  updateShift: (id: string, data: Prisma.CashShiftUncheckedUpdateInput, tx: TxClient) =>
    tx.cashShift.update({ where: { id }, data, select: { id: true } }),

  /** Sum of drawer movements per type for a shift. */
  transactionTotals: (cashShiftId: string, db: Db = prisma) =>
    db.cashTransaction.groupBy({ by: ['type'], where: { cashShiftId }, _sum: { amount: true } }),
  transactions: (cashShiftId: string, db: Db = prisma) =>
    db.cashTransaction.findMany({
      where: { cashShiftId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { type: true, amount: true, balanceAfter: true, reason: true, createdAt: true },
    }),
  paymentTotals: (cashShiftId: string, db: Db = prisma) =>
    db.payment.groupBy({
      by: ['method', 'direction'],
      where: { cashShiftId, status: 'COMPLETED' },
      _sum: { amount: true },
    }),
  async saleTotals(cashShiftId: string, db: Db = prisma) {
    const [completed, cancelled] = await Promise.all([
      db.sale.aggregate({
        where: { cashShiftId, status: { in: ['COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED'] } },
        _sum: { grandTotal: true, refundedAmount: true },
        _count: { _all: true },
      }),
      db.sale.count({ where: { cashShiftId, status: 'CANCELLED' } }),
    ]);
    return {
      completed: completed._count._all,
      cancelled,
      gross: completed._sum.grandTotal,
      refunded: completed._sum.refundedAmount,
    };
  },
};
