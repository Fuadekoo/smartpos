import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

const person = { select: { id: true, firstName: true, lastName: true } } as const;

export const saleSelect = {
  id: true,
  invoiceNumber: true,
  receiptNumber: true,
  branchId: true,
  cashierId: true,
  customerId: true,
  cashShiftId: true,
  status: true,
  paymentStatus: true,
  subtotal: true,
  itemDiscountTotal: true,
  orderDiscountType: true,
  orderDiscountValue: true,
  orderDiscountAmount: true,
  discountTotal: true,
  taxableAmount: true,
  taxTotal: true,
  roundingAdjustment: true,
  grandTotal: true,
  amountPaid: true,
  changeDue: true,
  amountDue: true,
  refundedAmount: true,
  costTotal: true,
  isCreditSale: true,
  holdLabel: true,
  note: true,
  heldAt: true,
  completedAt: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  updatedAt: true,
  branch: {
    select: { id: true, code: true, name: true, address: true, phone: true, tinNumber: true },
  },
  cashier: person,
  cancelledBy: person,
  cancelAuthorizedBy: person,
  customer: {
    select: { id: true, code: true, name: true, phone: true, tinNumber: true, loyaltyCardNo: true },
  },
  items: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      productId: true,
      productName: true,
      sku: true,
      barcode: true,
      quantity: true,
      unitPrice: true,
      priceType: true,
      discountType: true,
      discountValue: true,
      discountAmount: true,
      taxRate: true,
      taxAmount: true,
      lineSubtotal: true,
      lineTotal: true,
      unitCost: true,
      costTotal: true,
      returnedQuantity: true,
      packagingId: true,
      packagingName: true,
      packagingFactor: true,
      createdAt: true,
      batches: {
        select: {
          batchId: true,
          quantity: true,
          unitCost: true,
          batch: { select: { batchNumber: true, expiryDate: true } },
        },
      },
    },
  },
  payments: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      direction: true,
      method: true,
      amount: true,
      tenderedAmount: true,
      changeAmount: true,
      reference: true,
      provider: true,
      status: true,
      saleReturnId: true,
      paidAt: true,
    },
  },
  returns: {
    select: { id: true, returnNumber: true, totalRefund: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.SaleSelect;

export type SaleRecord = Prisma.SaleGetPayload<{ select: typeof saleSelect }>;

/** Compact shape for lists. */
export const saleSummarySelect = {
  id: true,
  invoiceNumber: true,
  receiptNumber: true,
  status: true,
  paymentStatus: true,
  grandTotal: true,
  amountPaid: true,
  amountDue: true,
  refundedAmount: true,
  isCreditSale: true,
  holdLabel: true,
  heldAt: true,
  completedAt: true,
  createdAt: true,
  branch: { select: { id: true, code: true } },
  cashier: person,
  customer: { select: { id: true, name: true } },
  _count: { select: { items: true } },
} satisfies Prisma.SaleSelect;

export type SaleSummaryRecord = Prisma.SaleGetPayload<{ select: typeof saleSummarySelect }>;

export interface LockedSale {
  id: string;
  status: string;
  branchId: string;
  cashierId: string;
}

export const saleRepository = {
  findById(id: string, db: Db = prisma): Promise<SaleRecord | null> {
    return db.sale.findUnique({ where: { id }, select: saleSelect });
  },

  findByIdempotencyKey(key: string, db: Db = prisma) {
    return db.sale.findUnique({
      where: { idempotencyKey: key },
      select: { id: true, status: true, cashierId: true },
    });
  },

  async lock(tx: TxClient, id: string): Promise<LockedSale | null> {
    const rows = await tx.$queryRaw<LockedSale[]>`
      SELECT "id", "status"::text AS "status", "branchId", "cashierId" FROM "sales" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  },

  async list(
    params: {
      where: Prisma.SaleWhereInput;
      orderBy: Prisma.SaleOrderByWithRelationInput[];
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: SaleSummaryRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.sale.findMany({ ...params, select: saleSummarySelect }),
      db.sale.count({ where: params.where }),
    ]);
    return { items, total };
  },

  create(data: Prisma.SaleUncheckedCreateInput, tx: TxClient) {
    return tx.sale.create({ data, select: { id: true } });
  },

  update(id: string, data: Prisma.SaleUncheckedUpdateInput, tx: TxClient) {
    return tx.sale.update({ where: { id }, data, select: { id: true } });
  },

  delete(id: string, tx: TxClient) {
    return tx.sale.delete({ where: { id }, select: { id: true } });
  },

  replaceItems(saleId: string, items: Prisma.SaleItemCreateManyInput[], tx: TxClient) {
    return tx.saleItem
      .deleteMany({ where: { saleId } })
      .then(() => tx.saleItem.createMany({ data: items }));
  },

  createItem(data: Prisma.SaleItemUncheckedCreateInput, tx: TxClient) {
    return tx.saleItem.create({ data, select: { id: true } });
  },

  updateItem(id: string, data: Prisma.SaleItemUncheckedUpdateInput, tx: TxClient) {
    return tx.saleItem.update({ where: { id }, data, select: { id: true } });
  },

  deleteItem(id: string, tx: TxClient) {
    return tx.saleItem.delete({ where: { id }, select: { id: true } });
  },

  findItems(saleId: string, tx: TxClient) {
    return tx.saleItem.findMany({
      where: { saleId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        productId: true,
        quantity: true,
        discountType: true,
        discountValue: true,
        packagingId: true,
        packagingFactor: true,
      },
    });
  },

  createItemBatches(data: Prisma.SaleItemBatchCreateManyInput[], tx: TxClient) {
    return data.length ? tx.saleItemBatch.createMany({ data }) : Promise.resolve({ count: 0 });
  },

  createPayment(data: Prisma.PaymentUncheckedCreateInput, tx: TxClient) {
    return tx.payment.create({ data, select: { id: true } });
  },
};

export const paymentRepository = {
  async list(
    params: {
      where: Prisma.PaymentWhereInput;
      skip: number;
      take: number;
      sortOrder: 'asc' | 'desc';
    },
    db: Db = prisma,
  ) {
    const select = {
      id: true,
      direction: true,
      method: true,
      amount: true,
      tenderedAmount: true,
      changeAmount: true,
      reference: true,
      provider: true,
      status: true,
      paidAt: true,
      sale: {
        select: { id: true, invoiceNumber: true, branch: { select: { id: true, code: true } } },
      },
      saleReturn: { select: { id: true, returnNumber: true } },
      receivedBy: person,
    } satisfies Prisma.PaymentSelect;
    const [items, total] = await Promise.all([
      db.payment.findMany({
        where: params.where,
        select,
        orderBy: [{ paidAt: params.sortOrder }, { id: params.sortOrder }],
        skip: params.skip,
        take: params.take,
      }),
      db.payment.count({ where: params.where }),
    ]);
    return { items, total };
  },
};
