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

// -----------------------------------------------------------------------------
// Tap to phone (Android companion app charges the card on its own NFC reader)
// -----------------------------------------------------------------------------

export { TAP_TO_PHONE_PROVIDER } from '../../constants/payments.js';

export type TapToPhoneMode = 'disabled' | 'mock' | 'sdk';
let tapModeOverride: TapToPhoneMode | undefined;

/** disabled | mock (simulated taps, no real card) | sdk (the Visa Tap to Pay SDK). */
export function tapToPhoneMode(): TapToPhoneMode {
  return tapModeOverride ?? env.TAP_TO_PHONE_MODE;
}

export function tapToPhoneEnabled(): boolean {
  return tapToPhoneMode() !== 'disabled';
}

/** Tests: force a tap-to-phone mode (undefined = back to config). */
export function setTapToPhoneModeForTesting(mode: TapToPhoneMode | undefined) {
  tapModeOverride = mode;
}

export interface TapToPhoneCredentials {
  merchantId: string;
  merchantSecret: string;
}
let tapCredentialsOverride: TapToPhoneCredentials | null | undefined;

/** SDK credentials for the phones (sdk mode). Never log the secret. */
export function tapToPhoneCredentials(): TapToPhoneCredentials | null {
  if (tapCredentialsOverride !== undefined) return tapCredentialsOverride;
  const merchantId = env.VA_TAP_MERCHANT_ID ?? env.VA_MERCHANT_ID;
  const merchantSecret = env.VA_TAP_SECRET_KEY;
  return merchantId && merchantSecret ? { merchantId, merchantSecret } : null;
}

/** Tests: fake SDK credentials (undefined = back to config). */
export function setTapToPhoneCredentialsForTesting(
  creds: TapToPhoneCredentials | null | undefined,
) {
  tapCredentialsOverride = creds;
}
