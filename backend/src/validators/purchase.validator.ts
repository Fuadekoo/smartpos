import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema } from '../utils/pagination.js';
import {
  costSchema,
  dateInput,
  moneySchema,
  optionalNullableString,
  quantitySchema,
  rateSchema,
  uuidSchema,
} from './common.validator.js';

const positiveQuantity = quantitySchema.refine(
  (v) => Number(v) > 0,
  'Quantity must be greater than zero',
);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

const purchaseLine = z.object({
  productId: uuidSchema,
  packagingId: uuidSchema.nullable().optional().openapi({
    description:
      'Buy in this packaging of the product (e.g. a crate). quantity and unitCost are then per package; stock is still kept in base units (quantity × factor).',
  }),
  quantity: positiveQuantity.openapi({
    description: 'Number of base units, or of packages when packagingId is given',
  }),
  unitCost: costSchema.openapi({
    description:
      'Supplier price per base unit (or per package when packagingId is given), excluding VAT',
  }),
  discountAmount: moneySchema.optional().openapi({ description: 'Discount on this line (amount)' }),
  taxRate: rateSchema
    .optional()
    .openapi({ description: "VAT % (defaults to the product's tax category)" }),
});

const uniqueProducts = (items: Array<{ productId: string }>) =>
  new Set(items.map((i) => i.productId)).size === items.length;

const header = {
  supplierId: uuidSchema,
  branchId: uuidSchema.optional().openapi({ description: 'Receiving branch (defaults to yours)' }),
  expectedDate: isoDate.optional(),
  supplierInvoiceNumber: optionalNullableString(100),
  supplierInvoiceDate: isoDate.nullable().optional(),
  shippingCost: moneySchema.optional(),
  otherCharges: moneySchema.optional(),
  discountAmount: moneySchema.optional().openapi({ description: 'Order-level discount (amount)' }),
  note: optionalNullableString(1000),
};

export const createPurchaseSchema = z
  .object({
    ...header,
    items: z
      .array(purchaseLine)
      .min(1)
      .max(500)
      .refine(uniqueProducts, 'Each product may appear only once'),
  })
  .openapi('CreatePurchaseRequest');

export const updatePurchaseSchema = z
  .object({
    ...header,
    items: z
      .array(purchaseLine)
      .min(1)
      .max(500)
      .refine(uniqueProducts, 'Each product may appear only once'),
  })
  .omit({ branchId: true })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update')
  .openapi('UpdatePurchaseRequest');

export const receivePurchaseSchema = z
  .object({
    items: z
      .array(
        z.object({
          purchaseItemId: uuidSchema,
          quantity: positiveQuantity.openapi({
            description: 'Base units to receive (packaged lines: packages × factor)',
          }),
          batchNumber: z.string().trim().min(1).max(64).optional(),
          lotNumber: optionalNullableString(64),
          expiryDate: isoDate.optional(),
          manufactureDate: isoDate.optional(),
        }),
      )
      .min(1)
      .max(500),
    deliveryNote: optionalNullableString(100),
    supplierInvoiceNumber: optionalNullableString(100),
    supplierInvoiceDate: isoDate.optional(),
    note: optionalNullableString(500),
  })
  .openapi('ReceivePurchaseRequest');

export const purchaseReturnSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    items: z
      .array(
        z.object({
          purchaseItemId: uuidSchema,
          quantity: positiveQuantity.openapi({
            description: 'Base units to return (packaged lines: packages × factor)',
          }),
          batchId: uuidSchema
            .optional()
            .openapi({ description: 'Batch to return from (otherwise first-expiring first)' }),
        }),
      )
      .min(1)
      .max(500),
  })
  .openapi('PurchaseReturnRequest');

export const reasonSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .openapi('ReasonRequest');

export const PURCHASE_STATUSES = [
  'DRAFT',
  'ORDERED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
  'CLOSED',
] as const;

export const listPurchasesQuerySchema = buildListQuerySchema(
  ['orderDate', 'createdAt', 'grandTotal', 'expectedDate'],
  'orderDate',
).extend({
  supplierId: uuidSchema.optional(),
  branchId: uuidSchema.optional(),
  status: z.enum(PURCHASE_STATUSES).optional(),
  paymentStatus: z
    .enum(['PENDING', 'PARTIALLY_PAID', 'PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'])
    .optional(),
  from: dateInput.optional(),
  to: dateInput.optional(),
});

// --- Responses ----------------------------------------------------------------
const personRef = z.object({ id: z.uuid(), name: z.string() });

export const purchaseResponseSchema = z
  .object({
    id: z.uuid(),
    purchaseNumber: z.string(),
    status: z.enum(PURCHASE_STATUSES),
    paymentStatus: z.string(),
    supplier: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    branch: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    supplierInvoiceNumber: z.string().nullable(),
    supplierInvoiceDate: z.string().nullable(),
    orderDate: z.iso.datetime(),
    expectedDate: z.string().nullable(),
    items: z.array(
      z.object({
        id: z.uuid(),
        product: z.object({
          id: z.uuid(),
          name: z.string(),
          sku: z.string(),
          trackBatches: z.boolean(),
          trackExpiry: z.boolean(),
          unit: z.object({
            id: z.uuid(),
            name: z.string(),
            abbreviation: z.string(),
            allowDecimal: z.boolean(),
          }),
          packagings: z
            .array(
              z.object({
                id: z.uuid(),
                name: z.string(),
                factor: z.string(),
                purchasePrice: z.string().nullable(),
                isDefaultPurchase: z.boolean(),
              }),
            )
            .openapi({ description: 'Packagings the product can currently be bought in' }),
        }),
        packaging: z
          .object({ id: z.uuid().nullable(), name: z.string(), factor: z.string() })
          .nullable()
          .openapi({
            description:
              'Packaging the line was ordered in (snapshot; id is null if it was deleted since). null = base units',
          }),
        quantityOrdered: z.string().openapi({ description: 'Base units' }),
        quantityReceived: z.string().openapi({ description: 'Base units' }),
        quantityReturned: z.string().openapi({ description: 'Base units' }),
        quantityOutstanding: z.string().openapi({ description: 'Base units' }),
        unitCost: z.string().openapi({ description: 'Cost per base unit (4 dp)' }),
        packageQuantityOrdered: z
          .string()
          .openapi({ description: 'quantityOrdered in packages (= base for unpackaged lines)' }),
        packageQuantityReceived: z.string(),
        packageQuantityReturned: z.string(),
        packageQuantityOutstanding: z.string(),
        packageUnitCost: z.string().openapi({
          description: 'Cost per package as ordered (= unitCost for unpackaged lines)',
        }),
        discountAmount: z.string(),
        taxRate: z.string(),
        taxAmount: z.string(),
        lineTotal: z.string(),
        landedUnitCost: z.string(),
      }),
    ),
    totals: z.object({
      subtotal: z.string(),
      discountAmount: z.string(),
      taxTotal: z.string(),
      shippingCost: z.string(),
      otherCharges: z.string(),
      grandTotal: z.string(),
      receivedTotal: z.string(),
      returnedTotal: z.string(),
      amountPaid: z.string(),
      amountDue: z.string(),
    }),
    receipts: z.array(
      z.object({
        id: z.uuid(),
        receiptNumber: z.string(),
        totalCost: z.string(),
        receivedAt: z.iso.datetime(),
      }),
    ),
    returns: z.array(
      z.object({
        id: z.uuid(),
        returnNumber: z.string(),
        totalAmount: z.string(),
        createdAt: z.iso.datetime(),
      }),
    ),
    payments: z.array(
      z.object({
        id: z.uuid(),
        paymentNumber: z.string(),
        amount: z.string(),
        method: z.string(),
        paidAt: z.iso.datetime(),
      }),
    ),
    note: z.string().nullable(),
    createdBy: personRef,
    approvedBy: personRef.nullable(),
    approvedAt: z.iso.datetime().nullable(),
    receivedAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('Purchase');

export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;
export type UpdatePurchaseInput = z.infer<typeof updatePurchaseSchema>;
export type ReceivePurchaseInput = z.infer<typeof receivePurchaseSchema>;
export type PurchaseReturnInput = z.infer<typeof purchaseReturnSchema>;
export type ListPurchasesQuery = z.infer<typeof listPurchasesQuerySchema>;
