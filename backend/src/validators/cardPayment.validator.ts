import { z } from 'zod';
import { paginationQuerySchema } from '../utils/pagination.js';
import { booleanQuery, moneySchema, uuidSchema } from './common.validator.js';
import { tenderSchema } from './pos.validator.js';

export const CARD_PAYMENT_STATUS = [
  'PENDING',
  'APPROVED',
  'DECLINED',
  'FAILED',
  'CANCELLED',
  'VOIDED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;

export const createCardPaymentSchema = z
  .object({
    saleId: uuidSchema.openapi({ description: 'The open cart (order) being paid' }),
    amount: moneySchema.openapi({ description: 'Amount to charge to the card' }),
    token: z.string().min(10).max(8192).openapi({
      description:
        'One-time card token from the hosted card fields (Microform transient token). Never a card number.',
    }),
    cardholder: z
      .object({
        firstName: z.string().trim().max(60).optional(),
        lastName: z.string().trim().max(60).optional(),
      })
      .optional(),
    otherTenders: z
      .array(tenderSchema)
      .max(9)
      .default([])
      .openapi({ description: 'Other tenders (e.g. cash) that pay the rest of the sale' }),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .openapi('CreateCardPaymentRequest');

export const listCardPaymentsQuerySchema = paginationQuerySchema.extend({
  branchId: uuidSchema.optional(),
  saleId: uuidSchema.optional(),
  status: z.enum(CARD_PAYMENT_STATUS).optional(),
  provider: z.string().trim().max(30).optional().openapi({ example: 'tap-to-phone' }),
  verified: booleanQuery
    .optional()
    .openapi({ description: 'Tap to phone: checked against the Business Center or not' }),
});

export const reversalSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .openapi('CardPaymentReversalRequest');

export const cardPaymentResponseSchema = z
  .object({
    id: z.uuid(),
    saleId: z.uuid(),
    amount: z.string(),
    currency: z.string(),
    status: z.enum(CARD_PAYMENT_STATUS),
    outcome: z.enum([
      'processing',
      'paid',
      'declined',
      'cancelled',
      'failed',
      'voided',
      'refunded',
      'attention',
    ]),
    maskedPan: z.string().nullable(),
    cardBrand: z.string().nullable(),
    authCode: z.string().nullable(),
    errorCode: z.string().nullable(),
    errorMessage: z.string().nullable(),
  })
  .openapi('CardPayment');

export type CreateCardPaymentInput = z.infer<typeof createCardPaymentSchema>;
export type ListCardPaymentsQuery = z.infer<typeof listCardPaymentsQuerySchema>;
