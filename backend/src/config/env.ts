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

    // Seed: demo users + sample catalog. When on, the login page also lists the
    // demo accounts for one-click sign-in. Defaults to on, except in production.
    SEED_SAMPLE_DATA: booleanString.optional(),
    // Password of every seeded user (default Demo123!).
    SEED_PASSWORD: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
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

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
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
