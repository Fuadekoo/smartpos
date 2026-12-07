import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  moneySchema,
  optionalNullableString,
  trimmedString,
  uuidSchema,
} from './common.validator.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const createExpenseCategorySchema = z
  .object({ name: trimmedString(100), description: optionalNullableString(255) })
  .openapi('CreateExpenseCategoryRequest');

export const updateExpenseCategorySchema = z
  .object({
    name: trimmedString(100),
    description: optionalNullableString(255),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update')
  .openapi('UpdateExpenseCategoryRequest');

export const listExpenseCategoriesQuerySchema = z.object({ isActive: booleanQuery.optional() });

export const EXPENSE_METHODS = [
  'CASH',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CARD',
  'CHEQUE',
  'OTHER',
] as const;

export const createExpenseSchema = z
  .object({
    branchId: uuidSchema.optional(),
    categoryId: uuidSchema,
    amount: moneySchema
      .refine((v) => Number(v) > 0, 'Amount must be greater than zero')
      .openapi({
        description: 'Total paid, including any tax',
      }),
    taxAmount: moneySchema
      .optional()
      .openapi({ description: 'Recoverable tax included in amount' }),
    paymentMethod: z.enum(EXPENSE_METHODS),
    reference: z.string().trim().max(100).optional(),
    payee: optionalNullableString(200),
    description: trimmedString(1000),
    expenseDate: isoDate.openapi({ example: '2026-11-20' }),
    receiptUrl: z
      .url({ protocol: /^https?$/ })
      .max(500)
      .optional(),
    paidFromCashDrawer: z
      .boolean()
      .default(false)
      .openapi({ description: 'Take the cash from your open cash shift (CASH only)' }),
  })
  .refine((v) => !v.taxAmount || Number(v.taxAmount) <= Number(v.amount), {
    path: ['taxAmount'],
    message: 'Tax cannot exceed the amount',
  })
  .refine((v) => !v.paidFromCashDrawer || v.paymentMethod === 'CASH', {
    path: ['paidFromCashDrawer'],
    message: 'Only cash expenses can be paid from the cash drawer',
  })
  .openapi('CreateExpenseRequest');

/** Financial fields are fixed once recorded; void and re-enter to change them. */
export const updateExpenseSchema = z
  .object({
    categoryId: uuidSchema,
    reference: optionalNullableString(100),
    payee: optionalNullableString(200),
    description: trimmedString(1000),
    expenseDate: isoDate,
    receiptUrl: z
      .url({ protocol: /^https?$/ })
      .max(500)
      .nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update')
  .openapi('UpdateExpenseRequest');

export const voidExpenseSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .openapi('VoidExpenseRequest');

export const listExpensesQuerySchema = buildListQuerySchema(
  ['expenseDate', 'amount', 'createdAt'],
  'expenseDate',
).extend({
  branchId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  paymentMethod: z.enum(EXPENSE_METHODS).optional(),
  from: isoDate.optional().openapi({ description: 'Expense date from (inclusive)' }),
  to: isoDate.optional().openapi({ description: 'Expense date to (inclusive)' }),
  includeVoided: booleanQuery.default(false),
});

export const expenseResponseSchema = z
  .object({
    id: z.uuid(),
    expenseNumber: z.string(),
    branch: z.object({ id: z.uuid(), code: z.string() }),
    category: z.object({ id: z.uuid(), name: z.string() }),
    amount: z.string(),
    taxAmount: z.string(),
    paymentMethod: z.enum(EXPENSE_METHODS),
    reference: z.string().nullable(),
    payee: z.string().nullable(),
    description: z.string(),
    expenseDate: z.string(),
    receiptUrl: z.string().nullable(),
    paidFromCashDrawer: z.boolean(),
    isVoided: z.boolean(),
    voidedAt: z.iso.datetime().nullable(),
    voidReason: z.string().nullable(),
    createdBy: z.object({ id: z.uuid(), name: z.string() }),
    createdAt: z.iso.datetime(),
  })
  .openapi('Expense');

export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;
export type ListExpensesQuery = z.infer<typeof listExpensesQuerySchema>;
export type CreateExpenseCategoryInput = z.infer<typeof createExpenseCategorySchema>;
export type UpdateExpenseCategoryInput = z.infer<typeof updateExpenseCategorySchema>;
