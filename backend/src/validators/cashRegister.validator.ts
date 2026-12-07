import { z } from 'zod';
import '../docs/registry.js';
import { paginationQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  codeSchema,
  dateInput,
  moneySchema,
  optionalNullableString,
  trimmedString,
  uuidSchema,
} from './common.validator.js';
import { supervisorSchema } from './pos.validator.js';

export const createRegisterSchema = z
  .object({
    branchId: uuidSchema.optional(),
    code: codeSchema(20).openapi({ example: 'TILL-1' }),
    name: trimmedString(100),
    description: optionalNullableString(255),
  })
  .openapi('CreateCashRegisterRequest');

export const updateRegisterSchema = z
  .object({
    name: trimmedString(100),
    description: optionalNullableString(255),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update')
  .openapi('UpdateCashRegisterRequest');

export const listRegistersQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  isActive: booleanQuery.optional(),
});

export const openShiftSchema = z
  .object({
    cashRegisterId: uuidSchema,
    openingBalance: moneySchema.openapi({ description: 'Cash float counted into the drawer' }),
    note: optionalNullableString(500),
  })
  .openapi('OpenShiftRequest');

export const closeShiftSchema = z
  .object({
    actualCash: moneySchema.openapi({ description: 'Cash counted in the drawer at close' }),
    note: optionalNullableString(500),
  })
  .openapi('CloseShiftRequest');

export const cashMovementSchema = z
  .object({
    type: z
      .enum(['CASH_IN', 'CASH_OUT'])
      .openapi({ description: 'CASH_IN = addition, CASH_OUT = withdrawal (e.g. to the safe)' }),
    amount: moneySchema.refine((v) => Number(v) > 0, 'Amount must be greater than zero'),
    reason: z.string().trim().min(3).max(500),
    authorization: supervisorSchema
      .optional()
      .openapi({ description: 'Required if you lack cash_shifts:manage' }),
  })
  .openapi('CashMovementRequest');

export const listShiftsQuerySchema = paginationQuerySchema.omit({ search: true }).extend({
  branchId: uuidSchema.optional(),
  cashRegisterId: uuidSchema.optional(),
  cashierId: uuidSchema.optional(),
  status: z.enum(['OPEN', 'CLOSED']).optional(),
  from: dateInput.optional(),
  to: dateInput.optional(),
});

export const shiftReportQuerySchema = z.object({
  includeTransactions: booleanQuery.default(true),
});

export const registerResponseSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    isActive: z.boolean(),
    branch: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    openShift: z
      .object({
        id: z.uuid(),
        shiftNumber: z.string(),
        cashier: z.object({ id: z.uuid(), name: z.string() }),
        openedAt: z.iso.datetime(),
      })
      .nullable(),
  })
  .openapi('CashRegister');

export const shiftReportResponseSchema = z
  .object({
    id: z.uuid(),
    shiftNumber: z.string(),
    status: z.enum(['OPEN', 'CLOSED']),
    register: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    branch: z.object({ id: z.uuid(), code: z.string() }),
    cashier: z.object({ id: z.uuid(), name: z.string() }),
    openedAt: z.iso.datetime(),
    closedAt: z.iso.datetime().nullable(),
    closedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    cash: z.object({
      openingBalance: z.string(),
      cashSales: z.string(),
      cashRefunds: z.string(),
      cashIn: z.string(),
      cashOut: z.string(),
      customerPayments: z.string(),
      supplierPayments: z.string(),
      expenses: z.string(),
      expectedCash: z.string(),
      actualCash: z.string().nullable(),
      difference: z.string().nullable(),
    }),
    sales: z.object({
      completed: z.number().int(),
      cancelled: z.number().int(),
      grossSales: z.string(),
      refunds: z.string(),
    }),
    paymentsByMethod: z.array(
      z.object({ method: z.string(), received: z.string(), refunded: z.string(), net: z.string() }),
    ),
    transactions: z
      .array(
        z.object({
          type: z.string(),
          amount: z.string(),
          balanceAfter: z.string(),
          reason: z.string().nullable(),
          createdAt: z.iso.datetime(),
        }),
      )
      .optional(),
  })
  .openapi('ShiftReport');

export type CreateRegisterInput = z.infer<typeof createRegisterSchema>;
export type UpdateRegisterInput = z.infer<typeof updateRegisterSchema>;
export type OpenShiftInput = z.infer<typeof openShiftSchema>;
export type CloseShiftInput = z.infer<typeof closeShiftSchema>;
export type CashMovementInput = z.infer<typeof cashMovementSchema>;
export type ListShiftsQuery = z.infer<typeof listShiftsQuerySchema>;
