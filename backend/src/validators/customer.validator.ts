import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema, paginationQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  codeSchema,
  dateInput,
  moneySchema,
  optionalNullableString,
  phoneSchema,
  trimmedString,
  uuidSchema,
} from './common.validator.js';

const customerFields = {
  code: codeSchema(30).optional().openapi({ description: 'Generated (CUS-000001) when omitted' }),
  type: z.enum(['INDIVIDUAL', 'BUSINESS']).optional(),
  name: trimmedString(200),
  phone: phoneSchema.nullable().optional(),
  email: z.email().max(255).nullable().optional(),
  address: optionalNullableString(255),
  city: optionalNullableString(100),
  tinNumber: optionalNullableString(50),
  loyaltyCardNo: optionalNullableString(50),
  creditLimit: moneySchema.optional().openapi({ description: 'Requires customers:credit' }),
  notes: optionalNullableString(2000),
};

export const createCustomerSchema = z
  .object({
    ...customerFields,
    branchId: uuidSchema
      .optional()
      .openapi({ description: 'Registering branch (defaults to yours)' }),
    openingBalance: moneySchema
      .optional()
      .openapi({ description: 'Existing debt (requires customers:credit)' }),
  })
  .openapi('CreateCustomerRequest');

export const updateCustomerSchema = z
  .object({ ...customerFields, isActive: z.boolean() })
  .omit({ code: true })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update')
  .openapi('UpdateCustomerRequest');

export const listCustomersQuerySchema = buildListQuerySchema(
  ['name', 'code', 'currentBalance', 'loyaltyPoints', 'createdAt'],
  'name',
).extend({
  isActive: booleanQuery.optional(),
  type: z.enum(['INDIVIDUAL', 'BUSINESS']).optional(),
  hasBalance: booleanQuery.optional().openapi({ description: 'Only customers who owe money' }),
});

export const customerStatementQuerySchema = z.object({
  from: dateInput.optional(),
  to: dateInput.optional(),
});

export const customerHistoryQuerySchema = paginationQuerySchema.omit({ search: true }).extend({
  from: dateInput.optional(),
  to: dateInput.optional(),
});

export const CUSTOMER_PAYMENT_METHODS = [
  'CASH',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CARD',
  'CHEQUE',
  'OTHER',
] as const;

export const createCustomerPaymentSchema = z
  .object({
    amount: moneySchema.refine((v) => Number(v) > 0, 'Amount must be greater than zero'),
    method: z.enum(CUSTOMER_PAYMENT_METHODS),
    reference: z.string().trim().max(100).optional(),
    provider: z.string().trim().max(50).optional(),
    branchId: uuidSchema.optional(),
    saleId: uuidSchema
      .optional()
      .openapi({ description: 'Apply to one sale; otherwise oldest unpaid sales first' }),
    note: optionalNullableString(500),
  })
  .refine(
    (v) => !['BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE'].includes(v.method) || Boolean(v.reference),
    {
      path: ['reference'],
      message: 'A transaction reference is required for this payment method',
    },
  )
  .openapi('CreateCustomerPaymentRequest');

export const loyaltyAdjustSchema = z
  .object({
    points: z
      .string()
      .regex(
        /^-?\d{1,10}(\.\d{1,2})?$/,
        'Points as a number with up to 2 decimals (negative to deduct)',
      )
      .refine((v) => Number(v) !== 0, 'Points cannot be zero'),
    note: z.string().trim().min(3).max(255),
  })
  .openapi('LoyaltyAdjustRequest');

export const customerResponseSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    type: z.enum(['INDIVIDUAL', 'BUSINESS']),
    name: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    tinNumber: z.string().nullable(),
    loyaltyCardNo: z.string().nullable(),
    creditLimit: z.string(),
    currentBalance: z
      .string()
      .openapi({ description: 'Amount owed by the customer (negative = store credit)' }),
    availableCredit: z.string(),
    loyaltyPoints: z.string(),
    notes: z.string().nullable(),
    isActive: z.boolean(),
    registeredBranch: z.object({ id: z.uuid(), code: z.string() }).nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Customer');

export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
export type CreateCustomerPaymentInput = z.infer<typeof createCustomerPaymentSchema>;
export type CustomerHistoryQuery = z.infer<typeof customerHistoryQuerySchema>;
