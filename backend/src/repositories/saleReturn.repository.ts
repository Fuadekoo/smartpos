import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

const person = { select: { id: true, firstName: true, lastName: true } } as const;

export const saleReturnSelect = {
  id: true,
  returnNumber: true,
  saleId: true,
  branchId: true,
  reason: true,
  subtotal: true,
  discountTotal: true,
  taxTotal: true,
  totalRefund: true,
  costTotal: true,
  refundMethod: true,
  createdAt: true,
  sale: { select: { id: true, invoiceNumber: true, receiptNumber: true } },
  branch: { select: { id: true, code: true, name: true } },
  customer: { select: { id: true, name: true } },
  processedBy: person,
  authorizedBy: person,
  items: {
    select: {
      id: true,
      saleItemId: true,
      productId: true,
      quantity: true,
      unitPrice: true,
      discountAmount: true,
      taxAmount: true,
      lineTotal: true,
      unitCost: true,
      condition: true,
      restocked: true,
      product: { select: { name: true, sku: true } },
      saleItem: { select: { packagingName: true, packagingFactor: true } },
      batch: { select: { id: true, batchNumber: true } },
    },
  },
  payments: { select: { method: true, amount: true, reference: true } },
} satisfies Prisma.SaleReturnSelect;

export type SaleReturnRecord = Prisma.SaleReturnGetPayload<{ select: typeof saleReturnSelect }>;

export const saleReturnRepository = {
  findById(id: string, db: Db = prisma): Promise<SaleReturnRecord | null> {
    return db.saleReturn.findUnique({ where: { id }, select: saleReturnSelect });
  },

  async list(
    params: {
      where: Prisma.SaleReturnWhereInput;
      orderBy: Prisma.SaleReturnOrderByWithRelationInput;
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: SaleReturnRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.saleReturn.findMany({ ...params, select: saleReturnSelect }),
      db.saleReturn.count({ where: params.where }),
    ]);
    return { items, total };
  },

  create(data: Prisma.SaleReturnUncheckedCreateInput, tx: TxClient) {
    return tx.saleReturn.create({ data, select: { id: true } });
  },

  createItems(data: Prisma.SaleReturnItemCreateManyInput[], tx: TxClient) {
    return tx.saleReturnItem.createMany({ data });
  },

  /** Quantities and amounts already returned per sale line (and per batch). */
  previousReturns(saleId: string, tx: TxClient) {
    return tx.saleReturnItem.findMany({
      where: { saleReturn: { saleId } },
      select: {
        saleItemId: true,
        batchId: true,
        quantity: true,
        lineTotal: true,
        taxAmount: true,
        discountAmount: true,
        restocked: true,
      },
    });
  },
};
