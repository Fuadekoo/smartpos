import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import { Prisma } from '../generated/prisma/client.js';

export interface LockedCustomer {
  id: string;
  name: string;
  isActive: boolean;
  deletedAt: Date | null;
  creditLimit: Prisma.Decimal;
  currentBalance: Prisma.Decimal;
  loyaltyPoints: Prisma.Decimal;
  loyaltyCardNo: string | null;
}

export const customerRepository = {
  findBasic(id: string, db: Db = prisma) {
    return db.customer.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        phone: true,
        tinNumber: true,
        isActive: true,
        deletedAt: true,
        loyaltyCardNo: true,
        creditLimit: true,
        currentBalance: true,
      },
    });
  },

  /** Row lock for balance/loyalty updates. */
  async lock(tx: TxClient, id: string): Promise<LockedCustomer | null> {
    const rows = await tx.$queryRaw<LockedCustomer[]>`
      SELECT "id", "name", "isActive", "deletedAt", "creditLimit", "currentBalance", "loyaltyPoints", "loyaltyCardNo"
      FROM "customers" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  },

  update(id: string, data: Prisma.CustomerUncheckedUpdateInput, tx: TxClient) {
    return tx.customer.update({ where: { id }, data, select: { id: true } });
  },

  addLedgerEntry(data: Prisma.CustomerLedgerEntryUncheckedCreateInput, tx: TxClient) {
    return tx.customerLedgerEntry.create({ data, select: { id: true } });
  },

  addLoyaltyTransaction(data: Prisma.LoyaltyTransactionUncheckedCreateInput, tx: TxClient) {
    return tx.loyaltyTransaction.create({ data, select: { id: true } });
  },

  // --- Management -------------------------------------------------------------

  findById(id: string, db: Db = prisma): Promise<CustomerRecord | null> {
    return db.customer.findFirst({ where: { id, deletedAt: null }, select: customerSelect });
  },

  async list(
    params: {
      where: Prisma.CustomerWhereInput;
      orderBy: Prisma.CustomerOrderByWithRelationInput[];
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: CustomerRecord[]; total: number }> {
    const where = { ...params.where, deletedAt: null };
    const [items, total] = await Promise.all([
      db.customer.findMany({ ...params, where, select: customerSelect }),
      db.customer.count({ where }),
    ]);
    return { items, total };
  },

  codeExists: (code: string, db: Db = prisma) =>
    db.customer.count({ where: { code } }).then((n) => n > 0),

  create(data: Prisma.CustomerUncheckedCreateInput, tx: TxClient) {
    return tx.customer.create({ data, select: { id: true } });
  },

  updateProfile(id: string, data: Prisma.CustomerUncheckedUpdateInput, db: Db = prisma) {
    return db.customer.update({ where: { id }, data, select: customerSelect });
  },

  hardDelete(id: string, tx: TxClient) {
    return tx.customer.delete({ where: { id }, select: { id: true } });
  },

  async hasHistory(id: string, db: Db = prisma): Promise<boolean> {
    const [sales, payments, entries] = await Promise.all([
      db.sale.count({ where: { customerId: id } }),
      db.customerPayment.count({ where: { customerId: id } }),
      db.customerLedgerEntry.count({ where: { customerId: id } }),
    ]);
    return sales + payments + entries > 0;
  },

  /** Lifetime purchase statistics (completed sales, net of refunds). */
  async stats(id: string, db: Db = prisma) {
    const result = await db.sale.aggregate({
      where: { customerId: id, status: { in: ['COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED'] } },
      _sum: { grandTotal: true, refundedAmount: true },
      _count: { _all: true },
      _max: { completedAt: true },
    });
    return {
      saleCount: result._count._all,
      totalSpent: result._sum.grandTotal ?? null,
      totalRefunded: result._sum.refundedAmount ?? null,
      lastPurchaseAt: result._max.completedAt,
    };
  },

  async balanceBefore(customerId: string, before: Date, db: Db = prisma) {
    const entry = await db.customerLedgerEntry.findFirst({
      where: { customerId, createdAt: { lt: before } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { balanceAfter: true },
    });
    return entry?.balanceAfter ?? null;
  },

  ledgerEntries(
    customerId: string,
    range: { from?: Date | undefined; to?: Date | undefined },
    db: Db = prisma,
  ) {
    return db.customerLedgerEntry.findMany({
      where: {
        customerId,
        ...(range.from || range.to
          ? {
              createdAt: {
                ...(range.from ? { gte: range.from } : {}),
                ...(range.to ? { lte: range.to } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        createdAt: true,
        entryType: true,
        referenceNo: true,
        description: true,
        debit: true,
        credit: true,
        balanceAfter: true,
      },
    });
  },

  /** Credit sales with an outstanding balance, oldest first, locked for allocation. */
  async lockOutstandingSales(tx: TxClient, customerId: string, saleId?: string) {
    const saleFilter = saleId ? Prisma.sql`AND "id" = ${saleId}::uuid` : Prisma.empty;
    return tx.$queryRaw<
      Array<{
        id: string;
        invoiceNumber: string;
        amountDue: Prisma.Decimal;
        amountPaid: Prisma.Decimal;
        branchId: string;
      }>
    >`
      SELECT "id", "invoiceNumber", "amountDue", "amountPaid", "branchId" FROM "sales"
      WHERE "customerId" = ${customerId}::uuid AND "amountDue" > 0
        AND "status" IN ('COMPLETED', 'PARTIALLY_RETURNED') ${saleFilter}
      ORDER BY "completedAt" ASC, "id" ASC
      FOR UPDATE`;
  },

  createPayment(data: Prisma.CustomerPaymentUncheckedCreateInput, tx: TxClient) {
    return tx.customerPayment.create({ data, select: { id: true } });
  },

  findPayment(id: string, db: Db = prisma) {
    return db.customerPayment.findUnique({ where: { id }, select: customerPaymentSelect });
  },

  async listPayments(
    params: {
      where: Prisma.CustomerPaymentWhereInput;
      skip: number;
      take: number;
      sortOrder: 'asc' | 'desc';
    },
    db: Db = prisma,
  ) {
    const [items, total] = await Promise.all([
      db.customerPayment.findMany({
        where: params.where,
        select: customerPaymentSelect,
        orderBy: [{ paidAt: params.sortOrder }, { id: params.sortOrder }],
        skip: params.skip,
        take: params.take,
      }),
      db.customerPayment.count({ where: params.where }),
    ]);
    return { items, total };
  },

  async listLoyalty(customerId: string, page: { skip: number; take: number }, db: Db = prisma) {
    const where = { customerId };
    const [items, total] = await Promise.all([
      db.loyaltyTransaction.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          type: true,
          points: true,
          balanceAfter: true,
          note: true,
          createdAt: true,
          sale: { select: { id: true, invoiceNumber: true } },
        },
        ...page,
      }),
      db.loyaltyTransaction.count({ where }),
    ]);
    return { items, total };
  },
};

export const customerSelect = {
  id: true,
  code: true,
  type: true,
  name: true,
  phone: true,
  email: true,
  address: true,
  city: true,
  tinNumber: true,
  loyaltyCardNo: true,
  creditLimit: true,
  currentBalance: true,
  loyaltyPoints: true,
  notes: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  registeredBranch: { select: { id: true, code: true } },
} satisfies Prisma.CustomerSelect;

export type CustomerRecord = Prisma.CustomerGetPayload<{ select: typeof customerSelect }>;

export const customerPaymentSelect = {
  id: true,
  paymentNumber: true,
  amount: true,
  method: true,
  reference: true,
  provider: true,
  note: true,
  paidAt: true,
  sale: { select: { id: true, invoiceNumber: true } },
  branch: { select: { id: true, code: true } },
  receivedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.CustomerPaymentSelect;

export type CustomerPaymentRecord = Prisma.CustomerPaymentGetPayload<{
  select: typeof customerPaymentSelect;
}>;
