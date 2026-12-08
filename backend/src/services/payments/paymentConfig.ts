/**
 * The card payment settings in force: those saved in Settings → Payments
 * (database), or, until someone saves them there, the PAYMENT_* / VA_* /
 * TAP_TO_PHONE_MODE values from .env.
 *
 * Read synchronously everywhere (getPaymentProvider, the services). Loaded
 * at startup, reloaded right after a save, and re-checked every 30 seconds
 * so several API instances pick up a change made on one of them.
 */
import { env, paymentConfigIssues, tapToPhoneConfigIssues } from '../../config/env.js';
import { prisma } from '../../config/database.js';
import { logger } from '../../config/logger.js';
import { secretBox } from '../../utils/secretBox.js';

export type ProviderSetting = 'disabled' | 'mock' | 'visa-acceptance';
export type GatewayEnvironment = 'sandbox' | 'production';
export type TapModeSetting = 'disabled' | 'mock' | 'sdk';

export const GATEWAY_HOSTS: Record<GatewayEnvironment, string> = {
  sandbox: 'apitest.cybersource.com',
  production: 'api.cybersource.com',
};

export interface PaymentRuntimeConfig {
  /** Where these settings come from. */
  source: 'env' | 'database';
  provider: ProviderSetting;
  environment: GatewayEnvironment;
  currency: string | null;
  host: string | null;
  merchantId: string | null;
  keyId: string | null;
  secretKey: string | null;
  webhookSecret: string | null;
  tapMode: TapModeSetting;
  tapMerchantId: string | null;
  tapSecretKey: string | null;
  /** Saved settings that cannot be used (e.g. the encryption key changed). */
  problem: string | null;
  /** Database settings: when they last changed (detects changes from other instances). */
  version: string | null;
}

export function configFromEnv(): PaymentRuntimeConfig {
  const config: PaymentRuntimeConfig = {
    source: 'env',
    provider: env.PAYMENT_PROVIDER,
    environment: env.PAYMENT_ENV,
    currency: env.PAYMENT_CURRENCY ?? null,
    host: env.VA_HOST ?? null,
    merchantId: env.VA_MERCHANT_ID ?? null,
    keyId: env.VA_KEY_ID ?? null,
    secretKey: env.VA_SECRET_KEY ?? null,
    webhookSecret: env.VA_WEBHOOK_SECRET ?? null,
    tapMode: env.TAP_TO_PHONE_MODE,
    tapMerchantId: env.VA_TAP_MERCHANT_ID ?? null,
    tapSecretKey: env.VA_TAP_SECRET_KEY ?? null,
    problem: null,
    version: null,
  };
  return withoutUnsafeSettings(config, []);
}

/**
 * Never runs half configured: card payments (and phone taps) stay off until
 * the settings are complete and consistent, and `problem` says why.
 */
function withoutUnsafeSettings(
  config: PaymentRuntimeConfig,
  problems: string[],
): PaymentRuntimeConfig {
  const issues = configIssues(config);
  if (problems.length === 0 && issues.length === 0) return config;
  const where = config.source === 'env' ? ' (from the .env file)' : '';
  return {
    ...config,
    problem: [...problems, ...issues.map((i) => i.message)].join(' ') + where,
    provider: 'disabled',
    tapMode: 'disabled',
  };
}

/** The same checks as at boot (env.ts), on a candidate configuration. */
export function configIssues(c: PaymentRuntimeConfig): Array<{ path: string; message: string }> {
  const asEnv = {
    PAYMENT_PROVIDER: c.provider,
    PAYMENT_ENV: c.environment,
    VA_HOST: c.host ?? undefined,
    VA_MERCHANT_ID: c.merchantId ?? undefined,
    VA_KEY_ID: c.keyId ?? undefined,
    VA_SECRET_KEY: c.secretKey ?? undefined,
    VA_WEBHOOK_SECRET: c.webhookSecret ?? undefined,
    VA_TARGET_ORIGINS: env.VA_TARGET_ORIGINS,
    CORS_ORIGINS: env.CORS_ORIGINS,
    TAP_TO_PHONE_MODE: c.tapMode,
    VA_TAP_MERCHANT_ID: c.tapMerchantId ?? undefined,
    VA_TAP_SECRET_KEY: c.tapSecretKey ?? undefined,
  };
  return [...paymentConfigIssues(asEnv), ...tapToPhoneConfigIssues(asEnv)];
}

let current: PaymentRuntimeConfig = configFromEnv();

/** The settings in force right now. */
export function paymentConfig(): PaymentRuntimeConfig {
  return current;
}

function open(sealed: string | null, what: string, problems: string[]): string | null {
  if (!sealed) return null;
  try {
    return secretBox.open(sealed);
  } catch {
    problems.push(
      `The saved ${what} cannot be read (SETTINGS_ENCRYPTION_KEY changed?). Enter it again.`,
    );
    return null;
  }
}

async function readVersion(): Promise<string | null> {
  const [settings, creds] = await Promise.all([
    prisma.paymentGatewaySettings.findUnique({ where: { id: 1 }, select: { updatedAt: true } }),
    prisma.paymentGatewayCredential.aggregate({ _max: { updatedAt: true } }),
  ]);
  if (!settings) return null;
  return `${settings.updatedAt.toISOString()}|${creds._max.updatedAt?.toISOString() ?? ''}`;
}

/** Builds the configuration from the database (null = nothing saved there). */
export async function configFromDatabase(): Promise<PaymentRuntimeConfig | null> {
  const settings = await prisma.paymentGatewaySettings.findUnique({ where: { id: 1 } });
  if (!settings) return null;
  const environment: GatewayEnvironment =
    settings.environment === 'production' ? 'production' : 'sandbox';
  const creds = await prisma.paymentGatewayCredential.findUnique({ where: { environment } });
  const problems: string[] = [];
  const config: PaymentRuntimeConfig = {
    source: 'database',
    provider: (['disabled', 'mock', 'visa-acceptance'] as const).includes(
      settings.provider as ProviderSetting,
    )
      ? (settings.provider as ProviderSetting)
      : 'disabled',
    environment,
    currency: settings.currency,
    host: GATEWAY_HOSTS[environment],
    merchantId: creds?.merchantId ?? null,
    keyId: creds?.keyId ?? null,
    secretKey: open(creds?.secretKeyEnc ?? null, 'secret key', problems),
    webhookSecret: open(creds?.webhookSecretEnc ?? null, 'webhook secret', problems),
    tapMode: (['disabled', 'mock', 'sdk'] as const).includes(settings.tapMode as TapModeSetting)
      ? (settings.tapMode as TapModeSetting)
      : 'disabled',
    tapMerchantId: creds?.tapMerchantId ?? null,
    tapSecretKey: open(creds?.tapSecretKeyEnc ?? null, 'tap to phone secret key', problems),
    problem: null,
    version: await readVersion(),
  };
  return withoutUnsafeSettings(config, problems);
}

/** Loads the saved settings (or falls back to .env). Call after every save. */
export async function reloadPaymentConfig(): Promise<PaymentRuntimeConfig> {
  const fromDb = await configFromDatabase();
  current = fromDb ?? configFromEnv();
  if (current.problem) {
    logger.error(
      'Card payment settings are incomplete; card payments are off until fixed in Settings → Payments',
      {
        source: current.source,
        problem: current.problem,
      },
    );
  }
  return current;
}

/** Tests: use exactly this configuration (undefined = back to .env). */
export function setPaymentConfigForTesting(config: PaymentRuntimeConfig | undefined) {
  current = config ?? configFromEnv();
}

/** Picks up changes saved through another API instance. */
export function startPaymentConfigRefresh(intervalMs = 30_000): void {
  const timer = setInterval(() => {
    readVersion()
      .then(async (version) => {
        if (version !== current.version) await reloadPaymentConfig();
      })
      .catch((error: unknown) => logger.warn('Payment settings refresh failed', { error }));
  }, intervalMs);
  timer.unref();
}
