import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

const userName = { select: { id: true, firstName: true, lastName: true } } as const;

export const transferSelect = {
  id: true,
  transferNumber: true,
  status: true,
  fromBranchId: true,
  toBranchId: true,
  note: true,
  dispatchedAt: true,
  receivedAt: true,
  cancelledAt: true,
  createdAt: true,
  fromBranch: { select: { id: true, code: true, name: true } },
  toBranch: { select: { id: true, code: true, name: true } },
  createdBy: userName,
  receivedBy: userName,
  items: {
    select: {
      id: true,
      productId: true,
      batchId: true,
      quantity: true,
      quantityReceived: true,
      unitCost: true,
      product: { select: { id: true, name: true, sku: true } },
      batch: {
        select: {
          id: true,
          batchNumber: true,
          lotNumber: true,
          expiryDate: true,
          manufactureDate: true,
        },
      },
    },
    orderBy: { product: { name: 'asc' } },
  },
} satisfies Prisma.StockTransferSelect;

export type TransferRecord = Prisma.StockTransferGetPayload<{ select: typeof transferSelect }>;

export const stockTransferRepository = {
  findById(id: string, db: Db = prisma): Promise<TransferRecord | null> {
    return db.stockTransfer.findUnique({ where: { id }, select: transferSelect });
  },

  /** Row lock on the transfer header so dispatch/receive/cancel cannot race. */
  async lock(id: string, db: Db): Promise<{ status: string } | null> {
    const rows = await db.$queryRaw<Array<{ status: string }>>`
      SELECT "status"::text AS "status" FROM "stock_transfers" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  },

  async list(
    params: {
      where: Prisma.StockTransferWhereInput;
      orderBy: Prisma.StockTransferOrderByWithRelationInput;
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: TransferRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.stockTransfer.findMany({ ...params, select: transferSelect }),
      db.stockTransfer.count({ where: params.where }),
    ]);
    return { items, total };
  },

  create(data: Prisma.StockTransferUncheckedCreateInput, db: Db) {
    return db.stockTransfer.create({ data, select: { id: true } });
  },

  update(id: string, data: Prisma.StockTransferUncheckedUpdateInput, db: Db) {
    return db.stockTransfer.update({ where: { id }, data, select: { id: true } });
  },

  replaceItems(transferId: string, items: Prisma.StockTransferItemCreateManyInput[], db: Db) {
    return db.stockTransferItem
      .deleteMany({ where: { stockTransferId: transferId } })
      .then(() => db.stockTransferItem.createMany({ data: items }));
  },

  setItemReceived(itemId: string, quantityReceived: string | Prisma.Decimal, db: Db) {
    return db.stockTransferItem.update({ where: { id: itemId }, data: { quantityReceived } });
  },
};
