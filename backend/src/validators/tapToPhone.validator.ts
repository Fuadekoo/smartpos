import { z } from 'zod';
import { moneySchema, uuidSchema } from './common.validator.js';
import { cardPaymentResponseSchema } from './cardPayment.validator.js';
import { tenderSchema } from './pos.validator.js';

/** A random id the app makes once per install (not a hardware id). */
export const deviceIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._:-]{8,100}$/, 'Device id: 8-100 letters, digits, . _ : -')
  .openapi({ description: 'Random id the companion app generated on install' });

export const payCardSchema = z
  .object({
    amount: moneySchema.optional().openapi({
      description:
        'Amount for the card; default: the order total minus the other tenders. Checked against the order total.',
    }),
    otherTenders: z
      .array(tenderSchema)
      .max(9)
      .default([])
      .openapi({ description: 'Other tenders (e.g. cash) that pay the rest of the sale' }),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .openapi('PayCardRequest');

export const deviceConfigQuerySchema = z.object({ deviceId: deviceIdSchema });

export const pendingTapPaymentsQuerySchema = z.object({
  deviceId: deviceIdSchema,
  branchId: uuidSchema.optional(),
});

export const claimTapPaymentSchema = z
  .object({ deviceId: deviceIdSchema })
  .openapi('ClaimTapPaymentRequest');

export const TAP_RESULTS = ['APPROVED', 'DECLINED', 'CANCELLED', 'FAILED'] as const;

export const tapResultSchema = z
  .object({
    deviceId: deviceIdSchema,
    result: z.enum(TAP_RESULTS),
    transactionId: z.string().trim().min(1).max(64).optional().openapi({
      description: "The SDK's transaction identifier. Required for APPROVED.",
    }),
    authCode: z.string().trim().max(16).optional(),
    last4: z
      .string()
      .regex(/^\d{4}$/)
      .optional()
      .openapi({ description: 'Last four digits only. Never send the card number.' }),
    cardBrand: z.string().trim().max(20).optional(),
    amount: moneySchema.optional().openapi({ description: 'Amount the SDK charged' }),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    errorCode: z.string().trim().max(64).optional(),
    message: z.string().trim().max(255).optional(),
  })
  .refine((v) => v.result !== 'APPROVED' || !!v.transactionId, {
    message: 'transactionId is required for an approved payment',
    path: ['transactionId'],
  })
  .openapi('TapResultRequest');

export const verifyCardPaymentSchema = z
  .object({
    note: z.string().trim().min(3).max(500).openapi({
      description: 'What was checked, e.g. "Matches Business Center transaction 7966…"',
    }),
    refundedAmount: moneySchema.optional().openapi({
      description: 'Money given back in the Business Center for this payment, if any',
    }),
  })
  .openapi('VerifyCardPaymentRequest');

export const chargeDetailsSchema = z
  .object({
    paymentId: z.uuid(),
    amount: z.string(),
    currency: z.string(),
    invoiceNumber: z.string().nullable(),
    reference: z.string(),
    cashier: z.string(),
    createdAt: z.string(),
    claimedAt: z.string().nullable(),
    claimExpiresAt: z.string(),
  })
  .openapi('TapCharge');

export const pendingTapPaymentSchema = chargeDetailsSchema
  .extend({ claimedByThisDevice: z.boolean() })
  .openapi('PendingTapPayment');

export const deviceConfigResponseSchema = z
  .object({
    mode: z.enum(['mock', 'sdk']),
    environment: z.enum(['sandbox', 'production']),
    testMode: z.boolean(),
    providerMode: z.enum(['TEST', 'LIVE']),
    merchantId: z.string().nullable(),
    merchantSecret: z.string().nullable().openapi({
      description: 'Acceptance Devices secret key (sdk mode). Keep it in the Android Keystore.',
    }),
    currency: z.string(),
    claimMinutes: z.number(),
    resultMinutes: z.number(),
    terminal: z.object({
      id: z.uuid(),
      name: z.string(),
      branch: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    }),
  })
  .openapi('TapDeviceConfig');

export { cardPaymentResponseSchema };

export type PayCardInput = z.infer<typeof payCardSchema>;
export type PendingTapPaymentsQuery = z.infer<typeof pendingTapPaymentsQuerySchema>;
export type ClaimTapPaymentInput = z.infer<typeof claimTapPaymentSchema>;
export type TapResultInput = z.infer<typeof tapResultSchema>;
export type VerifyCardPaymentInput = z.infer<typeof verifyCardPaymentSchema>;
