import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const movementSelect = {
  id: true,
  type: true,
  quantityChange: true,
  quantityBefore: true,
  quantityAfter: true,
  unitCost: true,
  totalCost: true,
  referenceType: true,
  referenceId: true,
  referenceNo: true,
  note: true,
  createdAt: true,
  product: { select: { id: true, name: true, sku: true } },
  branch: { select: { id: true, code: true } },
  batch: { select: { id: true, batchNumber: true } },
  performedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.StockMovementSelect;

export type MovementRecord = Prisma.StockMovementGetPayload<{ select: typeof movementSelect }>;

export const stockMovementRepository = {
  async list(
    params: {
      where: Prisma.StockMovementWhereInput;
      orderBy: Prisma.StockMovementOrderByWithRelationInput[];
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: MovementRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.stockMovement.findMany({ ...params, select: movementSelect }),
      db.stockMovement.count({ where: params.where }),
    ]);
    return { items, total };
  },

  findById(id: string, db: Db = prisma) {
    return db.stockMovement.findUnique({
      where: { id },
      select: { ...movementSelect, branchId: true },
    });
  },
};
