import { env, isProduction, isTest } from './env.js';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type LogMeta = Record<string, unknown>;

const LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Keys whose values must never reach the logs. */
const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'currentpassword',
  'newpassword',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'secret',
  'apikey',
  'clientsecret',
]);

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  const output: LogMeta = {};
  for (const [key, inner] of Object.entries(value)) {
    output[key] = REDACTED_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : redact(inner, depth + 1);
  }
  return output;
}

function write(level: LogLevel, message: string, meta?: LogMeta): void {
  if (isTest && level !== 'error') return;
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[env.LOG_LEVEL]) return;

  const timestamp = new Date().toISOString();
  const safeMeta = meta ? (redact(meta) as LogMeta) : undefined;
  const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;

  if (isProduction) {
    // Structured JSON lines for log aggregators.
    stream.write(`${JSON.stringify({ timestamp, level, message, ...safeMeta })}\n`);
    return;
  }

  const metaText = safeMeta && Object.keys(safeMeta).length ? ` ${JSON.stringify(safeMeta)}` : '';
  stream.write(`${timestamp} ${level.toUpperCase().padEnd(5)} ${message}${metaText}\n`);
}

export const logger = {
  debug: (message: string, meta?: LogMeta) => write('debug', message, meta),
  info: (message: string, meta?: LogMeta) => write('info', message, meta),
  warn: (message: string, meta?: LogMeta) => write('warn', message, meta),
  error: (message: string, meta?: LogMeta) => write('error', message, meta),
};
