/**
 * Picks the payment provider from PAYMENT_PROVIDER. Going live is a matter of
 * environment variables: the same code runs against the sandbox and production.
 */
import { env } from '../../config/env.js';
import { createCybersourceApi } from './cybersourceClient.js';
import { MockProvider } from './mock.provider.js';
import type { PaymentProvider } from './types.js';
import { VisaAcceptanceProvider } from './visaAcceptance.provider.js';

let cached: PaymentProvider | null | undefined;
let override: PaymentProvider | null | undefined;

export function paymentsEnabled(): boolean {
  return getPaymentProvider() !== null;
}

/** The configured provider, or null when card payments are disabled. */
export function getPaymentProvider(): PaymentProvider | null {
  if (override !== undefined) return override;
  if (cached !== undefined) return cached;
  cached = buildProvider();
  return cached;
}

function buildProvider(): PaymentProvider | null {
  switch (env.PAYMENT_PROVIDER) {
    case 'disabled':
      return null;
    case 'mock':
      return new MockProvider();
    case 'visa-acceptance':
      // Presence is guaranteed by env validation (paymentConfigIssues).
      return new VisaAcceptanceProvider({
        api: createCybersourceApi({
          host: env.VA_HOST!,
          merchantId: env.VA_MERCHANT_ID!,
          keyId: env.VA_KEY_ID!,
          secretKey: env.VA_SECRET_KEY!,
          timeoutMs: env.PAYMENT_TIMEOUT_MS,
        }),
        targetOrigins: env.VA_TARGET_ORIGINS ?? env.CORS_ORIGINS,
        commerceIndicator: env.VA_COMMERCE_INDICATOR,
        timeoutMs: env.PAYMENT_TIMEOUT_MS,
        statusRetries: env.PAYMENT_STATUS_RETRIES,
        billTo: {
          address1: env.VA_BILL_TO_ADDRESS1,
          locality: env.VA_BILL_TO_CITY,
          administrativeArea: env.VA_BILL_TO_STATE,
          postalCode: env.VA_BILL_TO_POSTAL_CODE,
          country: env.VA_BILL_TO_COUNTRY,
          email: env.VA_BILL_TO_EMAIL,
        },
      });
  }
}

/** Tests: replace the provider (null = disabled, undefined = back to config). */
export function setPaymentProviderForTesting(provider: PaymentProvider | null | undefined) {
  override = provider;
}

export const paymentEnvironment = (): 'SANDBOX' | 'PRODUCTION' =>
  env.PAYMENT_ENV === 'production' ? 'PRODUCTION' : 'SANDBOX';
