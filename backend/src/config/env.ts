import 'dotenv/config';
import { z } from 'zod';

/**
 * Centralised, validated environment configuration.
 * The process refuses to start if required variables are missing or invalid,
 * so misconfiguration is caught at boot instead of at request time.
 */

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const csv = z.string().transform((value) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);

/** Durations such as "15m", "7d", "3600s". */
const duration = z.string().regex(/^\d+[smhd]$/, 'Use a duration like 30s, 15m, 12h or 7d');

export const SANDBOX_HOST_PREFIX = 'apitest.';

/**
 * Card-payment settings that must agree with each other. Checked at boot so a
 * half-configured gateway (or sandbox keys pointed at production) never starts.
 */
export function paymentConfigIssues(env: {
  PAYMENT_PROVIDER: 'disabled' | 'mock' | 'visa-acceptance';
  PAYMENT_ENV: 'sandbox' | 'production';
  VA_HOST?: string | undefined;
  VA_MERCHANT_ID?: string | undefined;
  VA_KEY_ID?: string | undefined;
  VA_SECRET_KEY?: string | undefined;
  VA_WEBHOOK_SECRET?: string | undefined;
  VA_TARGET_ORIGINS?: string[] | undefined;
  CORS_ORIGINS: string[];
}): Array<{ path: string; message: string }> {
  const issues: Array<{ path: string; message: string }> = [];
  const production = env.PAYMENT_ENV === 'production';

  if (env.PAYMENT_PROVIDER === 'mock' && production) {
    issues.push({
      path: 'PAYMENT_PROVIDER',
      message:
        'The mock provider is for sandbox only; use visa-acceptance with PAYMENT_ENV=production',
    });
  }
  if (env.PAYMENT_PROVIDER !== 'visa-acceptance') return issues;

  for (const key of ['VA_HOST', 'VA_MERCHANT_ID', 'VA_KEY_ID', 'VA_SECRET_KEY'] as const) {
    if (!env[key]) {
      issues.push({
        path: key,
        message: `${key} is required when PAYMENT_PROVIDER=visa-acceptance`,
      });
    }
  }
  if (env.VA_HOST) {
    const sandboxHost = env.VA_HOST.toLowerCase().startsWith(SANDBOX_HOST_PREFIX);
    if (production && sandboxHost) {
      issues.push({
        path: 'VA_HOST',
        message: `PAYMENT_ENV=production cannot use the sandbox host ${env.VA_HOST} (use api.cybersource.com)`,
      });
    }
    if (!production && !sandboxHost) {
      issues.push({
        path: 'VA_HOST',
        message: `PAYMENT_ENV=sandbox must use a sandbox host such as apitest.cybersource.com, not ${env.VA_HOST}`,
      });
    }
  }
  if (production && !env.VA_WEBHOOK_SECRET) {
    issues.push({
      path: 'VA_WEBHOOK_SECRET',
      message: 'VA_WEBHOOK_SECRET is required in production so webhooks can be verified',
    });
  }
  const origins = env.VA_TARGET_ORIGINS ?? env.CORS_ORIGINS;
  for (const origin of origins) {
    let url: URL | null = null;
    try {
      url = new URL(origin);
    } catch {
      url = null;
    }
    const local = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1';
    if (!url || origin === '*' || (url.protocol !== 'https:' && !(local && !production))) {
      issues.push({
        path: env.VA_TARGET_ORIGINS ? 'VA_TARGET_ORIGINS' : 'CORS_ORIGINS',
        message: `Card fields can only be hosted on https origins (or http://localhost in sandbox): ${origin}`,
      });
    }
  }
  return issues;
}

/**
 * Tap to phone (Android companion app) settings. The Visa SDK runs on the
 * phone and needs the merchant ID and an "Acceptance Devices Secret Key"
 * there; the backend keeps them and hands them only to signed-in devices.
 */
export function tapToPhoneConfigIssues(env: {
  TAP_TO_PHONE_MODE: 'disabled' | 'mock' | 'sdk';
  PAYMENT_ENV: 'sandbox' | 'production';
  VA_MERCHANT_ID?: string | undefined;
  VA_TAP_MERCHANT_ID?: string | undefined;
  VA_TAP_SECRET_KEY?: string | undefined;
}): Array<{ path: string; message: string }> {
  const issues: Array<{ path: string; message: string }> = [];
  if (env.TAP_TO_PHONE_MODE === 'mock' && env.PAYMENT_ENV === 'production') {
    issues.push({
      path: 'TAP_TO_PHONE_MODE',
      message:
        'The simulated tap-to-phone mode is for sandbox only; use sdk with PAYMENT_ENV=production',
    });
  }
  if (env.TAP_TO_PHONE_MODE !== 'sdk') return issues;
  if (!env.VA_TAP_MERCHANT_ID && !env.VA_MERCHANT_ID) {
    issues.push({
      path: 'VA_TAP_MERCHANT_ID',
      message: 'VA_TAP_MERCHANT_ID (or VA_MERCHANT_ID) is required when TAP_TO_PHONE_MODE=sdk',
    });
  }
  if (!env.VA_TAP_SECRET_KEY) {
    issues.push({
      path: 'VA_TAP_SECRET_KEY',
      message:
        'VA_TAP_SECRET_KEY (an "Acceptance Devices Secret Key" from the Business Center) is required when TAP_TO_PHONE_MODE=sdk',
    });
  }
  return issues;
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().default('0.0.0.0'),
    API_PREFIX: z.string().startsWith('/').default('/api/v1'),
    APP_NAME: z.string().default('Supermarket POS API'),
    // IANA time zone used for business dates: expiry checks, daily reports, document years.
    BUSINESS_TIMEZONE: z
      .string()
      .default('Africa/Addis_Ababa')
      .refine((zone) => {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: zone });
          return true;
        } catch {
          return false;
        }
      }, 'Must be a valid IANA time zone, e.g. Africa/Addis_Ababa'),

    // Comma separated list of frontend origins allowed by CORS. "*" allows any (not allowed in production).
    CORS_ORIGINS: csv.default(['http://localhost:3000']),
    // Number of reverse proxies in front of the app (for correct client IPs in rate limiting / logs).
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    JSON_BODY_LIMIT: z.string().default('1mb'),
    // Folder for files the API stores (uploaded product images). Relative paths are from the working directory.
    DATA_DIR: z.string().min(1).default('data'),

    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_EXPIRES_IN: duration.default('15m'),
    JWT_REFRESH_EXPIRES_IN: duration.default('7d'),
    JWT_ISSUER: z.string().default('supermarket-pos-api'),
    // Low values are only accepted outside production (fast tests).
    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

    // Account protection
    AUTH_MAX_FAILED_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
    AUTH_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
    // Frontend page that receives ?token=... for password resets.
    PASSWORD_RESET_URL: z.url().default('http://localhost:3000/reset-password'),
    // Refresh token cookie (httpOnly). Defaults to Secure in production.
    REFRESH_COOKIE_NAME: z.string().default('refresh_token'),
    COOKIE_SECURE: booleanString.optional(),

    RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(15 * 60 * 1000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),

    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    // Log every SQL query (very verbose; development troubleshooting only).
    LOG_SQL: booleanString.default(false),
    // Background housekeeping (expired tokens, idempotency keys). 0 disables it.
    MAINTENANCE_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(60),
    SWAGGER_ENABLED: booleanString.default(true),

    // --- Card payments (payment gateway) -------------------------------------
    // disabled: no card gateway (CARD tenders are recorded manually, as before).
    // mock: offline simulator (sandbox only). visa-acceptance: Cybersource REST API.
    PAYMENT_PROVIDER: z.enum(['disabled', 'mock', 'visa-acceptance']).default('disabled'),
    PAYMENT_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
    // Charge currency (ISO 4217). Empty = the store's currency setting.
    PAYMENT_CURRENCY: z
      .string()
      .regex(/^[A-Za-z]{3}$/, 'Use a 3-letter ISO currency code, e.g. USD')
      .transform((code) => code.toUpperCase())
      .optional(),
    // How long to wait for the gateway before treating a call as timed out.
    PAYMENT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
    // Status checks (never authorizations) are retried this many times with backoff.
    PAYMENT_STATUS_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
    // Reconciliation job interval. 0 disables it.
    PAYMENT_RECONCILE_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(2),
    // A PENDING payment older than this is rechecked with the gateway.
    PAYMENT_PENDING_MINUTES: z.coerce.number().int().min(1).max(1440).default(5),

    // Visa Acceptance Solutions (Cybersource) credentials: Business Center →
    // Payment Configuration → Key Management → REST shared secret key.
    VA_HOST: z
      .string()
      .regex(/^[a-z0-9.-]+$/i, 'Host name only, e.g. apitest.cybersource.com')
      .optional(),
    VA_MERCHANT_ID: z.string().min(1).optional(),
    VA_KEY_ID: z.string().min(1).optional(),
    VA_SECRET_KEY: z.string().min(1).optional(),
    // Webhook (notification subscription) shared secret. Required in production.
    VA_WEBHOOK_SECRET: z.string().min(1).optional(),
    // Origins allowed to host the card fields (Microform). Defaults to CORS_ORIGINS.
    VA_TARGET_ORIGINS: csv.optional(),
    // internet (card typed in by the cashier) or moto (mail/telephone order).
    VA_COMMERCE_INDICATOR: z.enum(['internet', 'moto']).default('internet'),
    // Billing details sent with every authorization. Walk-in customers have no
    // address, so the store's own is used. Cybersource requires these unless
    // "relaxed address requirements" is enabled on the merchant account.
    VA_BILL_TO_ADDRESS1: z.string().max(60).optional(),
    VA_BILL_TO_CITY: z.string().max(50).optional(),
    VA_BILL_TO_STATE: z.string().max(20).optional(),
    VA_BILL_TO_POSTAL_CODE: z.string().max(10).optional(),
    VA_BILL_TO_COUNTRY: z
      .string()
      .regex(/^[A-Za-z]{2}$/, 'Use a 2-letter ISO country code, e.g. US')
      .transform((code) => code.toUpperCase())
      .optional(),
    VA_BILL_TO_EMAIL: z.email().optional(),

    // Tap to phone (Android companion app): disabled | mock (simulated, sandbox
    // only) | sdk (Visa Tap to Pay on Android SDK on the phone).
    TAP_TO_PHONE_MODE: z.enum(['disabled', 'mock', 'sdk']).default('disabled'),
    // Merchant ID the phone uses (defaults to VA_MERCHANT_ID).
    VA_TAP_MERCHANT_ID: z.string().min(1).optional(),
    // "Acceptance Devices Secret Key" for that merchant ID. Never logged, never sent to the browser.
    VA_TAP_SECRET_KEY: z.string().min(1).optional(),
    // How long a phone's claim on a payment keeps other phones away (minutes).
    TAP_TO_PHONE_CLAIM_MINUTES: z.coerce.number().int().min(1).max(60).default(3),
    // A tap payment with no result after this long is flagged for a manual check (minutes).
    TAP_TO_PHONE_RESULT_MINUTES: z.coerce.number().int().min(2).max(1440).default(10),

    // Encrypts secrets saved in the database (payment keys entered in Settings →
    // Payments). 32 random bytes, base64: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
    // Keep it safe and never change it without re-entering the keys.
    SETTINGS_ENCRYPTION_KEY: z
      .string()
      .refine(
        (v) => Buffer.from(v, 'base64').length === 32,
        'Must be 32 random bytes, base64 encoded',
      )
      .optional(),

    // Seed: demo users + sample catalog. When on, the login page also lists the
    // demo accounts for one-click sign-in. Defaults to on, except in production.
    SEED_SAMPLE_DATA: booleanString.optional(),
    // Password of every seeded user (default Demo123!).
    SEED_PASSWORD: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    // Card payment settings are not checked here: they can come from the
    // database (Settings → Payments). Incomplete .env payment values switch
    // card payments off with a clear message instead of stopping the server
    // (see services/payments/paymentConfig.ts).
    if (env.NODE_ENV !== 'production') return;
    if (env.CORS_ORIGINS.includes('*')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'Wildcard CORS origin is not allowed in production',
      });
    }
    if (env.BCRYPT_SALT_ROUNDS < 10) {
      ctx.addIssue({
        code: 'custom',
        path: ['BCRYPT_SALT_ROUNDS'],
        message: 'BCRYPT_SALT_ROUNDS must be at least 10 in production',
      });
    }
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'Access and refresh token secrets must differ in production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Every supported variable (used to verify .env.example stays complete). */
export const ENV_KEYS = Object.keys(envSchema.shape);

/**
 * Payment settings left blank in .env (e.g. `VA_SECRET_KEY=` waiting for the
 * real value) count as not set, so an unfilled template never blocks startup.
 */
export function withoutBlankPaymentSettings(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(source).filter(
      ([key, value]) =>
        !(
          /^(VA|PAYMENT|TAP_TO_PHONE)_|^SETTINGS_ENCRYPTION_KEY$/.test(key) &&
          (value ?? '').trim() === ''
        ),
    ),
  );
}

function loadEnv(): Env {
  const parsed = envSchema.safeParse(withoutBlankPaymentSettings(process.env));
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    // Logger depends on env, so write directly to stderr here.
    process.stderr.write(`Invalid environment configuration:\n${details}\n`);
    process.exit(1);
  }
  return Object.freeze(parsed.data);
}

export const env = loadEnv();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

/** Seed demo users/sample catalog and offer demo sign-ins on the login page. */
export const sampleDataEnabled = env.SEED_SAMPLE_DATA ?? !isProduction;
