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

const supplierFields = {
  code: codeSchema(30).optional().openapi({ description: 'Generated (SUP-000001) when omitted' }),
  name: trimmedString(200),
  contactPerson: optionalNullableString(150),
  phone: phoneSchema.nullable().optional(),
  alternatePhone: phoneSchema.nullable().optional(),
  email: z.email().max(255).nullable().optional(),
  address: optionalNullableString(255),
  city: optionalNullableString(100),
  region: optionalNullableString(100),
  country: optionalNullableString(100),
  tinNumber: optionalNullableString(50),
  vatRegistrationNo: optionalNullableString(50),
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
  notes: optionalNullableString(2000),
};

export const createSupplierSchema = z
  .object({
    ...supplierFields,
    openingBalance: moneySchema
      .optional()
      .openapi({ description: 'Amount already owed to the supplier when it is set up' }),
  })
  .openapi('CreateSupplierRequest');

export const updateSupplierSchema = z
  .object({ ...supplierFields, isActive: z.boolean() })
  .omit({ code: true })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update')
  .openapi('UpdateSupplierRequest');

export const listSuppliersQuerySchema = buildListQuerySchema(
  ['name', 'code', 'currentBalance', 'createdAt'],
  'name',
).extend({
  isActive: booleanQuery.optional(),
  hasBalance: booleanQuery.optional().openapi({ description: 'Only suppliers we owe money to' }),
});

export const statementQuerySchema = z.object({
  from: dateInput.optional(),
  to: dateInput.optional(),
});

export const PAYMENT_METHODS = [
  'CASH',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CARD',
  'CHEQUE',
  'OTHER',
] as const;

export const createSupplierPaymentSchema = z
  .object({
    amount: moneySchema.refine((v) => Number(v) > 0, 'Amount must be greater than zero'),
    method: z.enum(PAYMENT_METHODS),
    reference: z.string().trim().max(100).optional(),
    branchId: uuidSchema.optional().openapi({ description: 'Paying branch (defaults to yours)' }),
    purchaseId: uuidSchema
      .optional()
      .openapi({ description: 'Apply the payment to a specific purchase' }),
    paidAt: dateInput.optional(),
    note: optionalNullableString(500),
  })
  .refine((v) => !['BANK_TRANSFER', 'CHEQUE'].includes(v.method) || Boolean(v.reference), {
    path: ['reference'],
    message: 'A reference (transfer or cheque number) is required',
  })
  .openapi('CreateSupplierPaymentRequest');

export const listSupplierPaymentsQuerySchema = paginationQuerySchema.omit({ search: true }).extend({
  from: dateInput.optional(),
  to: dateInput.optional(),
});

export const supplierResponseSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    contactPerson: z.string().nullable(),
    phone: z.string().nullable(),
    alternatePhone: z.string().nullable(),
    email: z.string().nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    region: z.string().nullable(),
    country: z.string().nullable(),
    tinNumber: z.string().nullable(),
    vatRegistrationNo: z.string().nullable(),
    paymentTermsDays: z.number().int(),
    currentBalance: z
      .string()
      .openapi({ description: 'Amount we owe (negative = supplier owes us / advance)' }),
    notes: z.string().nullable(),
    isActive: z.boolean(),
    purchaseCount: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Supplier');

export const supplierPaymentResponseSchema = z
  .object({
    id: z.uuid(),
    paymentNumber: z.string(),
    amount: z.string(),
    method: z.string(),
    reference: z.string().nullable(),
    paidAt: z.iso.datetime(),
    purchase: z.object({ id: z.uuid(), purchaseNumber: z.string() }).nullable(),
    branch: z.object({ id: z.uuid(), code: z.string() }),
    createdBy: z.object({ id: z.uuid(), name: z.string() }),
    note: z.string().nullable(),
  })
  .openapi('SupplierPayment');

export const statementResponseSchema = z
  .object({
    supplier: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    from: z.iso.datetime().nullable(),
    to: z.iso.datetime().nullable(),
    openingBalance: z.string(),
    totalDebit: z.string(),
    totalCredit: z.string(),
    closingBalance: z.string(),
    entries: z.array(
      z.object({
        date: z.iso.datetime(),
        type: z.string(),
        referenceNo: z.string().nullable(),
        description: z.string().nullable(),
        debit: z.string(),
        credit: z.string(),
        balance: z.string(),
      }),
    ),
  })
  .openapi('SupplierStatement');

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;
export type ListSuppliersQuery = z.infer<typeof listSuppliersQuerySchema>;
export type CreateSupplierPaymentInput = z.infer<typeof createSupplierPaymentSchema>;
export type ListSupplierPaymentsQuery = z.infer<typeof listSupplierPaymentsQuerySchema>;
