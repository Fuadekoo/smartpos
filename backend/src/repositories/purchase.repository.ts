import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

const person = { select: { id: true, firstName: true, lastName: true } } as const;

export const purchaseSelect = {
  id: true,
  purchaseNumber: true,
  supplierId: true,
  branchId: true,
  status: true,
  paymentStatus: true,
  supplierInvoiceNumber: true,
  supplierInvoiceDate: true,
  orderDate: true,
  expectedDate: true,
  subtotal: true,
  discountAmount: true,
  taxTotal: true,
  shippingCost: true,
  otherCharges: true,
  grandTotal: true,
  receivedTotal: true,
  returnedTotal: true,
  amountPaid: true,
  amountDue: true,
  note: true,
  approvedAt: true,
  receivedAt: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  updatedAt: true,
  supplier: { select: { id: true, code: true, name: true } },
  branch: { select: { id: true, code: true, name: true } },
  createdBy: person,
  approvedBy: person,
  items: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      productId: true,
      quantityOrdered: true,
      quantityReceived: true,
      quantityReturned: true,
      unitCost: true,
      discountAmount: true,
      taxRate: true,
      taxAmount: true,
      lineTotal: true,
      packagingId: true,
      packagingName: true,
      packagingFactor: true,
      product: {
        select: {
          id: true,
          name: true,
          sku: true,
          trackBatches: true,
          trackExpiry: true,
          unit: { select: { id: true, name: true, abbreviation: true, allowDecimal: true } },
          packagings: {
            where: { canPurchase: true },
            select: {
              id: true,
              name: true,
              factor: true,
              purchasePrice: true,
              isDefaultPurchase: true,
            },
            orderBy: [{ sortOrder: 'asc' }, { factor: 'asc' }],
          },
        },
      },
    },
  },
  goodsReceipts: {
    select: { id: true, receiptNumber: true, totalCost: true, receivedAt: true },
    orderBy: { receivedAt: 'asc' },
  },
  returns: {
    select: { id: true, returnNumber: true, totalAmount: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
  payments: {
    select: { id: true, paymentNumber: true, amount: true, method: true, paidAt: true },
    orderBy: { paidAt: 'asc' },
  },
} satisfies Prisma.PurchaseSelect;

export type PurchaseRecord = Prisma.PurchaseGetPayload<{ select: typeof purchaseSelect }>;

export const purchaseSummarySelect = {
  id: true,
  purchaseNumber: true,
  status: true,
  paymentStatus: true,
  orderDate: true,
  expectedDate: true,
  grandTotal: true,
  receivedTotal: true,
  amountPaid: true,
  amountDue: true,
  supplierInvoiceNumber: true,
  supplier: { select: { id: true, code: true, name: true } },
  branch: { select: { id: true, code: true } },
  _count: { select: { items: true } },
} satisfies Prisma.PurchaseSelect;

export type PurchaseSummaryRecord = Prisma.PurchaseGetPayload<{
  select: typeof purchaseSummarySelect;
}>;

export const purchaseRepository = {
  findById(id: string, db: Db = prisma): Promise<PurchaseRecord | null> {
    return db.purchase.findUnique({ where: { id }, select: purchaseSelect });
  },

  async lock(tx: TxClient, id: string) {
    const rows = await tx.$queryRaw<
      Array<{ id: string; status: string; branchId: string; supplierId: string }>
    >`
      SELECT "id", "status"::text AS "status", "branchId", "supplierId" FROM "purchases" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  },

  async list(
    params: {
      where: Prisma.PurchaseWhereInput;
      orderBy: Prisma.PurchaseOrderByWithRelationInput[];
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: PurchaseSummaryRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.purchase.findMany({ ...params, select: purchaseSummarySelect }),
      db.purchase.count({ where: params.where }),
    ]);
    return { items, total };
  },

  create(data: Prisma.PurchaseUncheckedCreateInput, tx: TxClient) {
    return tx.purchase.create({ data, select: { id: true } });
  },

  update(id: string, data: Prisma.PurchaseUncheckedUpdateInput, tx: TxClient) {
    return tx.purchase.update({ where: { id }, data, select: { id: true } });
  },

  replaceItems(purchaseId: string, items: Prisma.PurchaseItemCreateManyInput[], tx: TxClient) {
    return tx.purchaseItem
      .deleteMany({ where: { purchaseId } })
      .then(() => tx.purchaseItem.createMany({ data: items }));
  },

  updateItem(id: string, data: Prisma.PurchaseItemUncheckedUpdateInput, tx: TxClient) {
    return tx.purchaseItem.update({ where: { id }, data, select: { id: true } });
  },

  createGoodsReceipt(data: Prisma.GoodsReceiptUncheckedCreateInput, tx: TxClient) {
    return tx.goodsReceipt.create({ data, select: { id: true } });
  },

  createGoodsReceiptItems(data: Prisma.GoodsReceiptItemCreateManyInput[], tx: TxClient) {
    return tx.goodsReceiptItem.createMany({ data });
  },

  createReturn(data: Prisma.PurchaseReturnUncheckedCreateInput, tx: TxClient) {
    return tx.purchaseReturn.create({ data, select: { id: true } });
  },

  createReturnItems(data: Prisma.PurchaseReturnItemCreateManyInput[], tx: TxClient) {
    return tx.purchaseReturnItem.createMany({ data });
  },

  findGoodsReceiptByKey(key: string, db: Db = prisma) {
    return db.goodsReceipt.findUnique({
      where: { idempotencyKey: key },
      select: { id: true, purchaseId: true },
    });
  },
};
