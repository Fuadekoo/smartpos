import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema, paginationQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  costSchema,
  dateInput,
  optionalNullableString,
  quantitySchema,
  uuidSchema,
} from './common.validator.js';

const positiveQuantity = quantitySchema.refine(
  (v) => Number(v) > 0,
  'Quantity must be greater than zero',
);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .openapi({ example: '2027-03-31' });

// --- Stock levels -------------------------------------------------------------

export const STOCK_STATUSES = ['in_stock', 'low_stock', 'out_of_stock'] as const;

export const listInventoryQuerySchema = buildListQuerySchema(
  ['name', 'sku', 'quantity', 'value', 'lastMovementAt'],
  'name',
).extend({
  branchId: uuidSchema.optional().openapi({ description: 'Defaults to your default branch' }),
  categoryId: uuidSchema.optional(),
  status: z.enum(STOCK_STATUSES).optional(),
  includeInactive: booleanQuery.default(false),
});

export const branchQuerySchema = z.object({ branchId: uuidSchema.optional() });

export const alertsQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  expiringWithinDays: z.coerce.number().int().min(1).max(365).default(30),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const valuationQuerySchema = z.object({
  branchId: uuidSchema.optional().openapi({ description: 'Omit for all branches you can access' }),
});

export const productStockParamsSchema = z.object({ productId: uuidSchema });

export const updateStockSettingsSchema = z
  .object({
    branchId: uuidSchema.optional(),
    minStockLevel: quantitySchema
      .nullable()
      .optional()
      .openapi({ description: 'Branch override; null = use product default' }),
    binLocation: optionalNullableString(50),
  })
  .refine((v) => v.minStockLevel !== undefined || v.binLocation !== undefined, 'Nothing to update')
  .openapi('UpdateStockSettingsRequest');

export const listBatchesQuerySchema = paginationQuerySchema
  .omit({ search: true, sortOrder: true })
  .extend({
    branchId: uuidSchema.optional(),
    productId: uuidSchema.optional(),
    expiringWithinDays: z.coerce.number().int().min(0).max(3650).optional(),
    expired: booleanQuery.optional(),
    includeEmpty: booleanQuery.default(false),
  });

// --- Adjustments --------------------------------------------------------------

const batchInput = {
  batchNumber: z.string().trim().min(1).max(64).optional(),
  lotNumber: optionalNullableString(64),
  expiryDate: isoDate.optional(),
  manufactureDate: isoDate.optional(),
};

export const STOCK_IN_REASONS = ['OPENING_STOCK', 'FOUND', 'CORRECTION', 'OTHER'] as const;
export const STOCK_OUT_REASONS = [
  'DAMAGE',
  'EXPIRY',
  'THEFT',
  'LOSS',
  'CORRECTION',
  'OTHER',
] as const;

export const stockInSchema = z
  .object({
    branchId: uuidSchema.optional(),
    reason: z.enum(STOCK_IN_REASONS).openapi({ description: 'OPENING_STOCK for initial balances' }),
    note: optionalNullableString(500),
    items: z
      .array(
        z.object({
          productId: uuidSchema,
          quantity: positiveQuantity,
          unitCost: costSchema.openapi({
            description: 'Cost per unit (drives average cost & valuation)',
          }),
          batchId: uuidSchema.optional().openapi({ description: 'Add to an existing batch' }),
          ...batchInput,
        }),
      )
      .min(1)
      .max(500),
  })
  .openapi('StockInRequest');

export const stockOutSchema = z
  .object({
    branchId: uuidSchema.optional(),
    reason: z.enum(STOCK_OUT_REASONS),
    note: optionalNullableString(500),
    items: z
      .array(
        z.object({
          productId: uuidSchema,
          quantity: positiveQuantity,
          batchId: uuidSchema
            .optional()
            .openapi({ description: 'Specific batch (otherwise first-expiring first)' }),
        }),
      )
      .min(1)
      .max(500),
  })
  .openapi('StockOutRequest');

export const stockCountSchema = z
  .object({
    branchId: uuidSchema.optional(),
    note: optionalNullableString(500),
    items: z
      .array(
        z.object({
          productId: uuidSchema,
          countedQuantity: quantitySchema,
          batchId: uuidSchema
            .optional()
            .openapi({ description: 'Required for batch-tracked products' }),
          unitCost: costSchema
            .optional()
            .openapi({ description: 'Cost for surplus found (defaults to average cost)' }),
        }),
      )
      .min(1)
      .max(1000),
  })
  .openapi('StockCountRequest');

export const listAdjustmentsQuerySchema = buildListQuerySchema(['createdAt'], 'createdAt').extend({
  branchId: uuidSchema.optional(),
  reason: z
    .enum(['STOCK_COUNT', 'DAMAGE', 'EXPIRY', 'THEFT', 'LOSS', 'FOUND', 'CORRECTION', 'OTHER'])
    .optional(),
  from: dateInput.optional(),
  to: dateInput.optional(),
});

// --- Stock movements ----------------------------------------------------------

export const MOVEMENT_TYPES = [
  'OPENING_STOCK',
  'PURCHASE_RECEIPT',
  'PURCHASE_RETURN',
  'SALE',
  'SALE_RETURN',
  'SALE_CANCELLATION',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'EXPIRED',
  'DAMAGED',
] as const;

export const REFERENCE_TYPES = [
  'OPENING',
  'GOODS_RECEIPT',
  'PURCHASE_RETURN',
  'SALE',
  'SALE_RETURN',
  'STOCK_ADJUSTMENT',
  'STOCK_TRANSFER',
] as const;

export const listMovementsQuerySchema = paginationQuerySchema.omit({ search: true }).extend({
  branchId: uuidSchema.optional(),
  productId: uuidSchema.optional(),
  batchId: uuidSchema.optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  referenceType: z.enum(REFERENCE_TYPES).optional(),
  referenceId: uuidSchema.optional(),
  from: dateInput.optional(),
  to: dateInput.optional(),
});

// --- Transfers ----------------------------------------------------------------

export const createTransferSchema = z
  .object({
    fromBranchId: uuidSchema,
    toBranchId: uuidSchema,
    note: optionalNullableString(500),
    items: z
      .array(
        z.object({
          productId: uuidSchema,
          quantity: positiveQuantity,
          batchId: uuidSchema.optional(),
        }),
      )
      .min(1)
      .max(500),
    dispatch: z
      .boolean()
      .default(false)
      .openapi({ description: 'Create and dispatch in one step' }),
  })
  .refine((v) => v.fromBranchId !== v.toBranchId, {
    path: ['toBranchId'],
    message: 'Choose a different destination branch',
  })
  .openapi('CreateStockTransferRequest');

export const receiveTransferSchema = z
  .object({
    note: optionalNullableString(500),
    items: z
      .array(z.object({ itemId: uuidSchema, quantityReceived: quantitySchema }))
      .optional()
      .openapi({ description: 'Omit to receive every line in full' }),
  })
  .openapi('ReceiveStockTransferRequest');

export const cancelTransferSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .openapi('CancelStockTransferRequest');

export const listTransfersQuerySchema = buildListQuerySchema(
  ['createdAt', 'dispatchedAt', 'receivedAt'],
  'createdAt',
).extend({
  branchId: uuidSchema.optional().openapi({ description: 'Transfers from or to this branch' }),
  direction: z.enum(['incoming', 'outgoing']).optional(),
  status: z.enum(['DRAFT', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED']).optional(),
});

// --- Responses (OpenAPI) ------------------------------------------------------

export const inventoryItemResponseSchema = z
  .object({
    product: z.object({
      id: z.uuid(),
      name: z.string(),
      sku: z.string(),
      barcode: z.string().nullable(),
      isActive: z.boolean(),
    }),
    category: z.object({ id: z.uuid(), name: z.string() }),
    unit: z.string(),
    quantity: z.string(),
    minStockLevel: z.string(),
    reorderQuantity: z.string().nullable(),
    status: z.enum(STOCK_STATUSES),
    averageCost: z.string().nullable(),
    stockValue: z.string().nullable(),
    trackBatches: z.boolean(),
    trackExpiry: z.boolean(),
    binLocation: z.string().nullable(),
    lastMovementAt: z.iso.datetime().nullable(),
  })
  .openapi('InventoryItem');

export const batchResponseSchema = z
  .object({
    id: z.uuid(),
    batchNumber: z.string(),
    lotNumber: z.string().nullable(),
    manufactureDate: z.string().nullable(),
    expiryDate: z.string().nullable(),
    daysToExpiry: z.number().int().nullable(),
    quantityReceived: z.string(),
    quantityRemaining: z.string(),
    unitCost: z.string().nullable(),
    receivedAt: z.iso.datetime(),
    product: z.object({ id: z.uuid(), name: z.string(), sku: z.string() }),
    branch: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  })
  .openapi('StockBatch');

export const movementResponseSchema = z
  .object({
    id: z.uuid(),
    type: z.enum(MOVEMENT_TYPES),
    quantityChange: z.string(),
    quantityBefore: z.string(),
    quantityAfter: z.string(),
    unitCost: z.string().nullable(),
    totalCost: z.string().nullable(),
    referenceType: z.enum(REFERENCE_TYPES),
    referenceId: z.uuid().nullable(),
    referenceNo: z.string().nullable(),
    note: z.string().nullable(),
    createdAt: z.iso.datetime(),
    product: z.object({ id: z.uuid(), name: z.string(), sku: z.string() }),
    branch: z.object({ id: z.uuid(), code: z.string() }),
    batch: z.object({ id: z.uuid(), batchNumber: z.string() }).nullable(),
    performedBy: z.object({ id: z.uuid(), name: z.string() }),
  })
  .openapi('StockMovement');

export const adjustmentResponseSchema = z
  .object({
    id: z.uuid(),
    adjustmentNumber: z.string(),
    reason: z.string(),
    note: z.string().nullable(),
    branch: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    createdBy: z.object({ id: z.uuid(), name: z.string() }),
    createdAt: z.iso.datetime(),
    totalValueChange: z.string().nullable(),
    items: z.array(
      z.object({
        product: z.object({ id: z.uuid(), name: z.string(), sku: z.string() }),
        batch: z.object({ id: z.uuid(), batchNumber: z.string() }).nullable(),
        quantityBefore: z.string(),
        quantityChange: z.string(),
        quantityAfter: z.string(),
        unitCost: z.string().nullable(),
      }),
    ),
  })
  .openapi('StockAdjustment');

export const transferResponseSchema = z
  .object({
    id: z.uuid(),
    transferNumber: z.string(),
    status: z.enum(['DRAFT', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED']),
    fromBranch: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    toBranch: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    note: z.string().nullable(),
    createdBy: z.object({ id: z.uuid(), name: z.string() }),
    receivedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    dispatchedAt: z.iso.datetime().nullable(),
    receivedAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    items: z.array(
      z.object({
        id: z.uuid(),
        product: z.object({ id: z.uuid(), name: z.string(), sku: z.string() }),
        batch: z
          .object({ id: z.uuid(), batchNumber: z.string(), expiryDate: z.string().nullable() })
          .nullable(),
        quantity: z.string(),
        quantityReceived: z.string(),
        shortage: z.string(),
        unitCost: z.string().nullable(),
      }),
    ),
  })
  .openapi('StockTransfer');

export type ListInventoryQuery = z.infer<typeof listInventoryQuerySchema>;
export type AlertsQuery = z.infer<typeof alertsQuerySchema>;
export type ListBatchesQuery = z.infer<typeof listBatchesQuerySchema>;
export type StockInInput = z.infer<typeof stockInSchema>;
export type StockOutInput = z.infer<typeof stockOutSchema>;
export type StockCountInput = z.infer<typeof stockCountSchema>;
export type ListAdjustmentsQuery = z.infer<typeof listAdjustmentsQuerySchema>;
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;
export type CreateTransferInput = z.infer<typeof createTransferSchema>;
export type ReceiveTransferInput = z.infer<typeof receiveTransferSchema>;
export type ListTransfersQuery = z.infer<typeof listTransfersQuerySchema>;
export type UpdateStockSettingsInput = z.infer<typeof updateStockSettingsSchema>;
