import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema, paginationQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  dateInput,
  moneySchema,
  optionalNullableString,
  quantitySchema,
  uuidSchema,
} from './common.validator.js';

const positiveQuantity = quantitySchema.refine(
  (v) => Number(v) > 0,
  'Quantity must be greater than zero',
);

export const discountSchema = z
  .object({
    type: z.enum(['PERCENTAGE', 'FIXED']),
    value: moneySchema.openapi({ description: 'Percent (0-100) or amount' }),
  })
  .openapi('Discount');

/**
 * A cart line: identify the product by id or by scanned code. Prices are never
 * accepted. A package line (crate, carton…) is chosen with `packagingId` or by
 * scanning the package barcode; its `quantity` then counts PACKAGES.
 */
export const lineInputSchema = z
  .object({
    productId: uuidSchema.optional(),
    code: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .optional()
      .openapi({ description: 'Scanned barcode or SKU (a package barcode sells that package)' }),
    packagingId: uuidSchema.nullable().optional().openapi({
      description:
        'Sell whole packages of the product (must be one of its sellable packagings); quantity then counts packages',
    }),
    quantity: positiveQuantity.default('1').openapi({
      description: 'Base units, or packages when the line is a package',
    }),
    discount: discountSchema.nullable().optional(),
  })
  .refine((v) => Boolean(v.productId) !== Boolean(v.code), 'Provide either productId or code')
  .openapi('CartLineInput');

const saleContext = {
  branchId: uuidSchema.optional().openapi({ description: 'Defaults to your default branch' }),
  customerId: uuidSchema.nullable().optional(),
  orderDiscount: discountSchema.nullable().optional(),
};

export const quoteSchema = z
  .object({ ...saleContext, items: z.array(lineInputSchema).min(1).max(500) })
  .openapi('QuoteRequest');

export const PAYMENT_METHODS = [
  'CASH',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CARD',
  'CHEQUE',
  'CUSTOMER_CREDIT',
  'OTHER',
] as const;

export const tenderSchema = z
  .object({
    method: z.enum(PAYMENT_METHODS),
    amount: moneySchema.openapi({
      description: 'Amount handed over; cash may exceed the total (change is returned)',
    }),
    reference: z
      .string()
      .trim()
      .max(100)
      .optional()
      .openapi({ description: 'Required for bank transfer and mobile money' }),
    provider: z.string().trim().max(50).optional().openapi({ example: 'telebirr' }),
  })
  .openapi('Tender');

const payments = z.array(tenderSchema).max(10).default([]);

export const checkoutSchema = z
  .object({
    ...saleContext,
    items: z.array(lineInputSchema).min(1).max(500),
    payments,
    note: optionalNullableString(500),
  })
  .openapi('CheckoutRequest');

export const createCartSchema = z
  .object({
    ...saleContext,
    items: z.array(lineInputSchema).max(500).default([]),
    note: optionalNullableString(500),
  })
  .openapi('CreateCartRequest');

export const updateCartSchema = z
  .object({
    customerId: uuidSchema.nullable(),
    orderDiscount: discountSchema.nullable(),
    note: optionalNullableString(500),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update')
  .openapi('UpdateCartRequest');

export const updateCartItemSchema = z
  .object({
    quantity: positiveQuantity.openapi({ description: 'Packages for a package line' }),
    discount: discountSchema.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide quantity or discount')
  .openapi('UpdateCartItemRequest');

export const holdCartSchema = z
  .object({ label: z.string().trim().max(100).optional() })
  .openapi('HoldCartRequest');

export const checkoutCartSchema = z
  .object({ payments, note: optionalNullableString(500) })
  .openapi('CheckoutCartRequest');

export const cartItemParamsSchema = z.object({ id: uuidSchema, itemId: uuidSchema });

export const listCartsQuerySchema = paginationQuerySchema.omit({ search: true }).extend({
  branchId: uuidSchema.optional(),
  held: booleanQuery.optional().openapi({ description: 'true = parked sales only' }),
  mine: booleanQuery
    .default(true)
    .openapi({ description: 'Only my carts (others need sales:view_all)' }),
});

// --- Sales history, cancellation, returns, payments ---------------------------

export const SALE_STATUSES = [
  'HELD',
  'COMPLETED',
  'PARTIALLY_RETURNED',
  'RETURNED',
  'CANCELLED',
] as const;
export const PAYMENT_STATUSES = [
  'PENDING',
  'PARTIALLY_PAID',
  'PAID',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
] as const;

export const listSalesQuerySchema = buildListQuerySchema(
  ['completedAt', 'createdAt', 'grandTotal'],
  'completedAt',
).extend({
  branchId: uuidSchema.optional(),
  cashierId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  status: z.enum(SALE_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  from: dateInput.optional(),
  to: dateInput.optional(),
});

export const receiptQuerySchema = z.object({
  format: z.enum(['json', 'text', 'html']).default('json'),
  width: z.coerce
    .number()
    .int()
    .min(32)
    .max(64)
    .default(42)
    .openapi({ description: 'Characters per line (text)' }),
});

export const supervisorSchema = z
  .object({ identifier: z.string().trim().min(3).max(255), password: z.string().min(1).max(200) })
  .openapi('SupervisorAuthorization');

export const cancelSaleSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    authorization: supervisorSchema
      .optional()
      .openapi({ description: 'Required if you lack sales:cancel' }),
  })
  .openapi('CancelSaleRequest');

export const REFUND_METHODS = [
  'CASH',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CARD',
  'CUSTOMER_CREDIT',
  'OTHER',
] as const;

export const createReturnSchema = z
  .object({
    saleId: uuidSchema,
    reason: z.string().trim().min(3).max(500),
    refundMethod: z.enum(REFUND_METHODS),
    refundReference: z.string().trim().max(100).optional(),
    items: z
      .array(
        z.object({
          saleItemId: uuidSchema,
          quantity: positiveQuantity,
          condition: z.enum(['RESELLABLE', 'DAMAGED', 'EXPIRED']).default('RESELLABLE').openapi({
            description: 'Only RESELLABLE goods go back into stock',
          }),
        }),
      )
      .min(1)
      .max(500),
    authorization: supervisorSchema
      .optional()
      .openapi({ description: 'Required if you lack sales:return' }),
    overrideReturnWindow: z.boolean().default(false),
  })
  .openapi('CreateSaleReturnRequest');

export const listReturnsQuerySchema = buildListQuerySchema(
  ['createdAt', 'totalRefund'],
  'createdAt',
).extend({
  branchId: uuidSchema.optional(),
  saleId: uuidSchema.optional(),
  from: dateInput.optional(),
  to: dateInput.optional(),
});

export const listPaymentsQuerySchema = paginationQuerySchema.omit({ search: true }).extend({
  branchId: uuidSchema.optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  direction: z.enum(['PAYMENT', 'REFUND']).optional(),
  from: dateInput.optional(),
  to: dateInput.optional(),
});

// --- Responses ----------------------------------------------------------------

const personRef = z.object({ id: z.uuid(), name: z.string() });

export const saleLineResponseSchema = z.object({
  id: z.uuid(),
  productId: z.uuid(),
  productName: z.string(),
  sku: z.string(),
  barcode: z.string().nullable(),
  packaging: z
    .object({ id: z.uuid().nullable(), name: z.string(), factor: z.string() })
    .nullable()
    .openapi({ description: 'Set when sold as a package (e.g. Crate, factor 24)' }),
  packageQuantity: z
    .string()
    .nullable()
    .openapi({ description: 'Packages sold (quantity ÷ factor), for display' }),
  packagePrice: z.string().nullable().openapi({ description: 'Price of one package' }),
  quantity: z.string().openapi({ description: 'Always base units (1 crate of 24 → 24)' }),
  unitPrice: z
    .string()
    .openapi({ description: 'Per base unit (rounded for package lines; see packagePrice)' }),
  priceType: z.string(),
  discount: discountSchema.nullable(),
  discountAmount: z.string(),
  taxRate: z.string(),
  taxAmount: z.string(),
  lineSubtotal: z.string(),
  lineTotal: z.string(),
  returnedQuantity: z.string(),
  unitCost: z.string().nullable(),
  batches: z.array(
    z.object({ batchNumber: z.string(), expiryDate: z.string().nullable(), quantity: z.string() }),
  ),
});

export const saleResponseSchema = z
  .object({
    id: z.uuid(),
    invoiceNumber: z.string().nullable(),
    receiptNumber: z.string().nullable(),
    status: z.enum(SALE_STATUSES),
    paymentStatus: z.enum(PAYMENT_STATUSES),
    branch: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    cashier: personRef,
    customer: z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable(),
    items: z.array(saleLineResponseSchema),
    orderDiscount: discountSchema.nullable(),
    totals: z.object({
      subtotal: z.string(),
      itemDiscountTotal: z.string(),
      orderDiscountAmount: z.string(),
      discountTotal: z.string(),
      taxableAmount: z.string(),
      taxTotal: z.string(),
      grandTotal: z.string(),
      amountPaid: z.string(),
      changeDue: z.string(),
      amountDue: z.string(),
      refundedAmount: z.string(),
      costTotal: z.string().nullable(),
    }),
    payments: z.array(
      z.object({
        id: z.uuid(),
        direction: z.enum(['PAYMENT', 'REFUND']),
        method: z.enum(PAYMENT_METHODS),
        amount: z.string(),
        tenderedAmount: z.string().nullable(),
        changeAmount: z.string(),
        reference: z.string().nullable(),
        provider: z.string().nullable(),
        status: z.enum(['COMPLETED', 'VOIDED']),
        paidAt: z.iso.datetime(),
      }),
    ),
    isCreditSale: z.boolean(),
    holdLabel: z.string().nullable(),
    note: z.string().nullable(),
    heldAt: z.iso.datetime().nullable(),
    completedAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('Sale');

export const quoteResponseSchema = z
  .object({
    branchId: z.uuid(),
    items: z.array(
      saleLineResponseSchema
        .pick({
          productId: true,
          productName: true,
          sku: true,
          quantity: true,
          unitPrice: true,
          priceType: true,
          discountAmount: true,
          taxRate: true,
          taxAmount: true,
          lineSubtotal: true,
          lineTotal: true,
        })
        .extend({
          packaging: z.object({ id: z.uuid(), name: z.string(), factor: z.string() }).nullable(),
          quantity: z
            .string()
            .openapi({ description: 'As requested: packages for a package line' }),
          baseQuantity: z.string().openapi({ description: 'Base units taken from stock' }),
          unitPrice: z.string().openapi({
            description: 'Price of one requested unit (one package for a package line)',
          }),
          stock: z.object({
            available: z.string(),
            sufficient: z
              .boolean()
              .openapi({ description: 'All lines of this product together, in base units' }),
          }),
        }),
    ),
    totals: z.object({
      subtotal: z.string(),
      itemDiscountTotal: z.string(),
      orderDiscountAmount: z.string(),
      discountTotal: z.string(),
      taxableAmount: z.string(),
      taxTotal: z.string(),
      grandTotal: z.string(),
    }),
    taxBreakdown: z.array(
      z.object({ rate: z.string(), taxableAmount: z.string(), taxAmount: z.string() }),
    ),
    pricesIncludeTax: z.boolean(),
  })
  .openapi('Quote');

export type LineInput = z.infer<typeof lineInputSchema>;
export type QuoteInput = z.infer<typeof quoteSchema>;
export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type CreateCartInput = z.infer<typeof createCartSchema>;
export type UpdateCartInput = z.infer<typeof updateCartSchema>;
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;
export type ListCartsQuery = z.infer<typeof listCartsQuerySchema>;
export type ListSalesQuery = z.infer<typeof listSalesQuerySchema>;
export type CreateReturnInput = z.infer<typeof createReturnSchema>;
export type ListReturnsQuery = z.infer<typeof listReturnsQuerySchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;
export type TenderInputBody = z.infer<typeof tenderSchema>;
export type DiscountBody = z.infer<typeof discountSchema>;

// --- Offline pack ------------------------------------------------------------------
export const offlinePackQuerySchema = z.object({
  branchId: uuidSchema.optional(),
});

const offlineProductSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  sku: z.string(),
  barcode: z.string().nullable(),
  sellingPrice: z.string(),
  wholesalePrice: z.string().nullable(),
  wholesaleMinQty: z.string().nullable(),
  imageUrl: z.string().nullable(),
  isActive: z.boolean(),
  unit: z.object({
    id: z.uuid(),
    name: z.string(),
    abbreviation: z.string(),
    allowDecimal: z.boolean(),
  }),
  category: z.object({ id: z.uuid(), name: z.string() }),
  taxCategory: z
    .object({ id: z.uuid(), name: z.string(), code: z.string(), rate: z.string() })
    .nullable(),
  packagings: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      factor: z.string(),
      barcode: z.string().nullable(),
      sellingPrice: z.string().nullable(),
      effectiveSellingPrice: z.string(),
      purchasePrice: z.string().nullable(),
      canSell: z.boolean(),
      canPurchase: z.boolean(),
      isDefaultPurchase: z.boolean(),
    }),
  ),
  stock: z.string().openapi({ description: 'On hand in the branch (base units) when packed' }),
});

export const offlinePackResponseSchema = z
  .object({
    generatedAt: z.string(),
    branch: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    settings: z.object({
      pricesIncludeTax: z.boolean(),
      requireOpenShift: z.boolean(),
      currency: z.object({ code: z.string(), symbol: z.string(), decimals: z.number() }),
    }),
    receipt: z.object({
      business: z.object({
        name: z.string(),
        legalName: z.string().nullable(),
        tinNumber: z.string().nullable(),
        address: z.string().nullable(),
        phone: z.string().nullable(),
      }),
      header: z.string().nullable(),
      footer: z.string().nullable(),
    }),
    products: z.array(offlineProductSchema),
    priceRules: z.array(
      z.object({
        id: z.uuid(),
        productId: z.uuid(),
        priceType: z.string(),
        price: z.string(),
        minQuantity: z.string(),
        branchId: z.uuid().nullable(),
        startsAt: z.string().nullable(),
        endsAt: z.string().nullable(),
      }),
    ),
    customers: z.array(
      z.object({
        id: z.uuid(),
        code: z.string(),
        type: z.string(),
        name: z.string(),
        phone: z.string().nullable(),
        tinNumber: z.string().nullable(),
        isMember: z.boolean(),
        creditLimit: z.string(),
        currentBalance: z.string(),
        availableCredit: z.string(),
        loyaltyPoints: z.string(),
        isActive: z.boolean(),
      }),
    ),
  })
  .openapi('OfflinePack');
