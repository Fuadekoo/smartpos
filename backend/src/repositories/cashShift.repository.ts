import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const cashShiftRepository = {
  findOpenForCashier(cashierId: string, branchId: string, db: Db = prisma) {
    return db.cashShift.findFirst({
      where: { cashierId, branchId, status: 'OPEN' },
      select: { id: true, shiftNumber: true, cashRegisterId: true },
    });
  },

  /** Locks the shift so drawer balances are computed one transaction at a time. */
  async lock(tx: TxClient, shiftId: string) {
    const rows = await tx.$queryRaw<
      Array<{ id: string; status: string; openingBalance: Prisma.Decimal }>
    >`
      SELECT "id", "status"::text AS "status", "openingBalance" FROM "cash_shifts" WHERE "id" = ${shiftId}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  },

  lastTransaction(shiftId: string, tx: TxClient) {
    return tx.cashTransaction.findFirst({
      where: { cashShiftId: shiftId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { balanceAfter: true },
    });
  },

  createTransaction(data: Prisma.CashTransactionUncheckedCreateInput, tx: TxClient) {
    return tx.cashTransaction.create({ data, select: { id: true, balanceAfter: true } });
  },
};
