/**
 * Picks the payment provider from the payment settings (Settings → Payments,
 * or .env until saved there). Going live is a matter of settings: the same
 * code runs against the sandbox and production.
 */
import { env } from '../../config/env.js';
import { createCybersourceApi } from './cybersourceClient.js';
import { MockProvider } from './mock.provider.js';
import { paymentConfig, type PaymentRuntimeConfig } from './paymentConfig.js';
import type { PaymentProvider } from './types.js';
import { VisaAcceptanceProvider } from './visaAcceptance.provider.js';

let cached: PaymentProvider | null | undefined;
/** The settings `cached` was built from: a new settings object rebuilds it. */
let cachedFor: PaymentRuntimeConfig | undefined;
let override: PaymentProvider | null | undefined;

export function paymentsEnabled(): boolean {
  return getPaymentProvider() !== null;
}

/** The configured provider, or null when card payments are disabled. */
export function getPaymentProvider(): PaymentProvider | null {
  if (override !== undefined) return override;
  const config = paymentConfig();
  if (cached !== undefined && cachedFor === config) return cached;
  cached = buildProvider(config);
  cachedFor = config;
  return cached;
}

/** Visa Acceptance with explicit keys (also used by "Test connection"). */
export function buildVisaAcceptanceProvider(keys: {
  host: string;
  merchantId: string;
  keyId: string;
  secretKey: string;
}): VisaAcceptanceProvider {
  return new VisaAcceptanceProvider({
    api: createCybersourceApi({ ...keys, timeoutMs: env.PAYMENT_TIMEOUT_MS }),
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

function buildProvider(config: PaymentRuntimeConfig): PaymentProvider | null {
  switch (config.provider) {
    case 'disabled':
      return null;
    case 'mock':
      return new MockProvider();
    case 'visa-acceptance':
      // Presence is checked before the settings are used (configIssues).
      if (!config.host || !config.merchantId || !config.keyId || !config.secretKey) return null;
      return buildVisaAcceptanceProvider({
        host: config.host,
        merchantId: config.merchantId,
        keyId: config.keyId,
        secretKey: config.secretKey,
      });
  }
}

/** Tests: replace the provider (null = disabled, undefined = back to config). */
export function setPaymentProviderForTesting(provider: PaymentProvider | null | undefined) {
  override = provider;
}

/** sandbox (test mode) or production (real money). */
export const gatewayEnvironment = () => paymentConfig().environment;

export const paymentEnvironment = (): 'SANDBOX' | 'PRODUCTION' =>
  gatewayEnvironment() === 'production' ? 'PRODUCTION' : 'SANDBOX';

/** Webhook signing secret (null = webhooks off). */
export const webhookSecret = () => paymentConfig().webhookSecret;

/** Charge currency from the settings (null = the store's currency). */
export const settingsCurrency = () => paymentConfig().currency;

// -----------------------------------------------------------------------------
// Tap to phone (Android companion app charges the card on its own NFC reader)
// -----------------------------------------------------------------------------

export { TAP_TO_PHONE_PROVIDER } from '../../constants/payments.js';

export type TapToPhoneMode = 'disabled' | 'mock' | 'sdk';
let tapModeOverride: TapToPhoneMode | undefined;

/** disabled | mock (simulated taps, no real card) | sdk (the Visa Tap to Pay SDK). */
export function tapToPhoneMode(): TapToPhoneMode {
  return tapModeOverride ?? paymentConfig().tapMode;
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
  const config = paymentConfig();
  const merchantId = config.tapMerchantId ?? config.merchantId;
  const merchantSecret = config.tapSecretKey;
  return merchantId && merchantSecret ? { merchantId, merchantSecret } : null;
}

/** Tests: fake SDK credentials (undefined = back to config). */
export function setTapToPhoneCredentialsForTesting(
  creds: TapToPhoneCredentials | null | undefined,
) {
  tapCredentialsOverride = creds;
}
