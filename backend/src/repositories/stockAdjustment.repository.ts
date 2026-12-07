import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const adjustmentSelect = {
  id: true,
  adjustmentNumber: true,
  reason: true,
  note: true,
  createdAt: true,
  branch: { select: { id: true, code: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  items: {
    select: {
      quantityBefore: true,
      quantityChange: true,
      quantityAfter: true,
      unitCost: true,
      product: { select: { id: true, name: true, sku: true } },
      batch: { select: { id: true, batchNumber: true } },
    },
  },
} satisfies Prisma.StockAdjustmentSelect;

export type AdjustmentRecord = Prisma.StockAdjustmentGetPayload<{
  select: typeof adjustmentSelect;
}>;

export const stockAdjustmentRepository = {
  create(data: Prisma.StockAdjustmentUncheckedCreateInput, db: Db) {
    return db.stockAdjustment.create({ data, select: { id: true } });
  },

  createItems(items: Prisma.StockAdjustmentItemCreateManyInput[], db: Db) {
    return db.stockAdjustmentItem.createMany({ data: items });
  },

  findById(id: string, db: Db = prisma): Promise<(AdjustmentRecord & { branchId: string }) | null> {
    return db.stockAdjustment.findUnique({
      where: { id },
      select: { ...adjustmentSelect, branchId: true },
    });
  },

  async list(
    params: {
      where: Prisma.StockAdjustmentWhereInput;
      orderBy: Prisma.StockAdjustmentOrderByWithRelationInput;
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: AdjustmentRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.stockAdjustment.findMany({ ...params, select: adjustmentSelect }),
      db.stockAdjustment.count({ where: params.where }),
    ]);
    return { items, total };
  },
};
