import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const supplierSelect = {
  id: true,
  code: true,
  name: true,
  contactPerson: true,
  phone: true,
  alternatePhone: true,
  email: true,
  address: true,
  city: true,
  region: true,
  country: true,
  tinNumber: true,
  vatRegistrationNo: true,
  paymentTermsDays: true,
  currentBalance: true,
  notes: true,
  isActive: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { purchases: true } },
} satisfies Prisma.SupplierSelect;

export type SupplierRecord = Prisma.SupplierGetPayload<{ select: typeof supplierSelect }>;

const person = { select: { id: true, firstName: true, lastName: true } } as const;

export const supplierPaymentSelect = {
  id: true,
  paymentNumber: true,
  amount: true,
  method: true,
  reference: true,
  paidAt: true,
  note: true,
  purchase: { select: { id: true, purchaseNumber: true } },
  branch: { select: { id: true, code: true } },
  createdBy: person,
} satisfies Prisma.SupplierPaymentSelect;

export type SupplierPaymentRecord = Prisma.SupplierPaymentGetPayload<{
  select: typeof supplierPaymentSelect;
}>;

export const supplierRepository = {
  findById(id: string, db: Db = prisma): Promise<SupplierRecord | null> {
    return db.supplier.findFirst({ where: { id, deletedAt: null }, select: supplierSelect });
  },

  async list(
    params: {
      where: Prisma.SupplierWhereInput;
      orderBy: Prisma.SupplierOrderByWithRelationInput[];
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: SupplierRecord[]; total: number }> {
    const where = { ...params.where, deletedAt: null };
    const [items, total] = await Promise.all([
      db.supplier.findMany({ ...params, where, select: supplierSelect }),
      db.supplier.count({ where }),
    ]);
    return { items, total };
  },

  codeExists: (code: string, db: Db = prisma) =>
    db.supplier.count({ where: { code } }).then((n) => n > 0),

  create(data: Prisma.SupplierUncheckedCreateInput, tx: TxClient) {
    return tx.supplier.create({ data, select: { id: true } });
  },

  update(id: string, data: Prisma.SupplierUncheckedUpdateInput, db: Db = prisma) {
    return db.supplier.update({ where: { id }, data, select: supplierSelect });
  },

  hardDelete(id: string, tx: TxClient) {
    return tx.supplier.delete({ where: { id }, select: { id: true } });
  },

  async hasHistory(id: string, db: Db = prisma): Promise<boolean> {
    const [purchases, payments, entries] = await Promise.all([
      db.purchase.count({ where: { supplierId: id } }),
      db.supplierPayment.count({ where: { supplierId: id } }),
      db.supplierLedgerEntry.count({ where: { supplierId: id } }),
    ]);
    return purchases + payments + entries > 0;
  },

  async lock(tx: TxClient, id: string) {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        currentBalance: Prisma.Decimal;
        isActive: boolean;
        deletedAt: Date | null;
      }>
    >`
      SELECT "id", "currentBalance", "isActive", "deletedAt" FROM "suppliers" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  },

  addLedgerEntry(data: Prisma.SupplierLedgerEntryUncheckedCreateInput, tx: TxClient) {
    return tx.supplierLedgerEntry.create({ data, select: { id: true } });
  },

  /** Balance after the last entry strictly before `before` (statement opening balance). */
  async balanceBefore(supplierId: string, before: Date, db: Db = prisma) {
    const entry = await db.supplierLedgerEntry.findFirst({
      where: { supplierId, createdAt: { lt: before } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { balanceAfter: true },
    });
    return entry?.balanceAfter ?? null;
  },

  ledgerEntries(
    supplierId: string,
    range: { from?: Date | undefined; to?: Date | undefined },
    db: Db = prisma,
  ) {
    return db.supplierLedgerEntry.findMany({
      where: {
        supplierId,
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

  createPayment(data: Prisma.SupplierPaymentUncheckedCreateInput, tx: TxClient) {
    return tx.supplierPayment.create({ data, select: { id: true } });
  },

  findPayment(id: string, db: Db = prisma): Promise<SupplierPaymentRecord | null> {
    return db.supplierPayment.findUnique({ where: { id }, select: supplierPaymentSelect });
  },

  async listPayments(
    params: {
      where: Prisma.SupplierPaymentWhereInput;
      skip: number;
      take: number;
      sortOrder: 'asc' | 'desc';
    },
    db: Db = prisma,
  ) {
    const [items, total] = await Promise.all([
      db.supplierPayment.findMany({
        where: params.where,
        select: supplierPaymentSelect,
        orderBy: [{ paidAt: params.sortOrder }, { id: params.sortOrder }],
        skip: params.skip,
        take: params.take,
      }),
      db.supplierPayment.count({ where: params.where }),
    ]);
    return { items, total };
  },
};
