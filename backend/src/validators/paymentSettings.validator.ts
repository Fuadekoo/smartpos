import { z } from 'zod';

export const PROVIDERS = ['disabled', 'mock', 'visa-acceptance'] as const;
export const ENVIRONMENTS = ['sandbox', 'production'] as const;
export const TAP_MODES = ['disabled', 'mock', 'sdk'] as const;

/** undefined = keep the saved value, null or "" = remove it, text = replace it. */
const secret = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : v))
    .refine((v) => v === null || pattern.test(v), message)
    .nullable()
    .optional();

const plain = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : v))
    .refine((v) => v === null || pattern.test(v), message)
    .nullable()
    .optional();

const BASE64 = /^[A-Za-z0-9+/]{20,300}={0,2}$/;

export const credentialInputSchema = z
  .object({
    merchantId: plain(/^[A-Za-z0-9_.-]{1,100}$/, 'Merchant ID: letters, digits, _ . - only'),
    keyId: plain(
      /^[A-Za-z0-9-]{8,100}$/,
      'Key ID: the "Key" value of the REST shared secret key (letters, digits, dashes)',
    ),
    secretKey: secret(BASE64, 'Secret key: the base64 "Shared Secret" of the REST key'),
    webhookSecret: secret(BASE64, 'Webhook secret: the base64 key of the webhook subscription'),
    tapMerchantId: plain(/^[A-Za-z0-9_.-]{1,100}$/, 'Merchant ID: letters, digits, _ . - only'),
    tapSecretKey: secret(
      /^\S{8,500}$/,
      'Acceptance Devices secret key: 8-500 characters, no spaces',
    ),
  })
  .openapi('PaymentCredentialInput');

export const updatePaymentSettingsSchema = z
  .object({
    provider: z.enum(PROVIDERS).openapi({
      description: 'disabled = no card gateway; mock = simulator (test mode only); visa-acceptance',
    }),
    environment: z.enum(ENVIRONMENTS).openapi({
      description: 'sandbox = test mode (no real money); production = real money',
    }),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{3}$/, 'Use a 3-letter ISO currency code, e.g. USD')
      .transform((v) => v.toUpperCase())
      .nullable()
      .optional()
      .openapi({ description: "Charge currency; empty = the store's currency setting" }),
    tapMode: z.enum(TAP_MODES).default('disabled'),
    credentials: z
      .object({
        sandbox: credentialInputSchema.optional(),
        production: credentialInputSchema.optional(),
      })
      .default({}),
    confirmProduction: z.boolean().optional().openapi({
      description: 'Must be true when switching to production (real money)',
    }),
  })
  .openapi('UpdatePaymentSettingsRequest');

export const testPaymentSettingsSchema = z
  .object({
    environment: z.enum(ENVIRONMENTS),
    /** Values typed but not saved yet (missing ones come from the saved keys). */
    credentials: credentialInputSchema.optional(),
  })
  .openapi('TestPaymentSettingsRequest');

const credentialView = z.object({
  merchantId: z.string().nullable(),
  keyId: z.string().nullable(),
  secretKeySet: z.boolean(),
  webhookSecretSet: z.boolean(),
  tapMerchantId: z.string().nullable(),
  tapSecretKeySet: z.boolean(),
  host: z.string(),
  lastTestAt: z.string().nullable(),
  lastTestOk: z.boolean().nullable(),
  lastTestMessage: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const paymentSettingsResponseSchema = z
  .object({
    source: z.enum(['env', 'database']).openapi({
      description: 'database = saved in Settings → Payments; env = still from the .env file',
    }),
    provider: z.enum(PROVIDERS),
    environment: z.enum(ENVIRONMENTS),
    currency: z.string().nullable(),
    tapMode: z.enum(TAP_MODES),
    problem: z.string().nullable(),
    canStoreSecrets: z.boolean(),
    envHasKeys: z.boolean().openapi({
      description: 'The .env file still holds payment keys (remove them once saved here)',
    }),
    paymentsInProgress: z.number(),
    credentials: z.object({ sandbox: credentialView, production: credentialView }),
  })
  .openapi('PaymentSettings');

export const testPaymentSettingsResponseSchema = z
  .object({ ok: z.boolean(), message: z.string(), testedAt: z.string() })
  .openapi('PaymentSettingsTestResult');

export type CredentialInput = z.infer<typeof credentialInputSchema>;
export type UpdatePaymentSettingsInput = z.infer<typeof updatePaymentSettingsSchema>;
export type TestPaymentSettingsInput = z.infer<typeof testPaymentSettingsSchema>;
