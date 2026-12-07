import { prisma, type TxClient } from '../config/database.js';
import { logger } from '../config/logger.js';
import { Prisma } from '../generated/prisma/client.js';

export interface TransactionOptions {
  /** Serializable is the safe default for stock and money; ReadCommitted for light work. */
  isolationLevel?: Prisma.TransactionIsolationLevel;
  /** Attempts on serialization failure / deadlock before giving up. */
  maxRetries?: number;
  timeoutMs?: number;
  maxWaitMs?: number;
}

const RETRYABLE_PRISMA_CODES = new Set(['P2034']); // write conflict / deadlock
const RETRYABLE_PG_CODES = new Set(['40001', '40P01']); // serialization_failure, deadlock_detected

/** Callbacks to run once the current transaction commits (keyed by its client). */
const afterCommitHooks = new WeakMap<object, Array<() => void>>();

/**
 * Runs `hook` after the transaction `tx` commits, never on rollback or for a
 * retried attempt. Use it for side effects such as real-time events. Outside
 * `withTransaction` the hook runs on the next tick.
 */
export function afterCommit(tx: TxClient, hook: () => void): void {
  const hooks = afterCommitHooks.get(tx);
  if (hooks) hooks.push(hook);
  else setImmediate(hook);
}

function runHooks(hooks: Array<() => void>): void {
  for (const hook of hooks) {
    try {
      hook();
    } catch (error) {
      logger.warn('afterCommit hook failed', { error });
    }
  }
}

export function isRetryableTransactionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (RETRYABLE_PRISMA_CODES.has(error.code)) return true;
  }
  const code = extractPgCode(error);
  return code !== undefined && RETRYABLE_PG_CODES.has(code);
}

/** Pulls the PostgreSQL SQLSTATE out of errors surfaced through the pg driver adapter. */
export function extractPgCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as {
    code?: unknown;
    meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; code?: unknown } } };
    cause?: { originalCode?: unknown; code?: unknown };
  };
  const nested =
    candidate.meta?.driverAdapterError?.cause?.originalCode ??
    candidate.cause?.originalCode ??
    candidate.cause?.code;
  if (typeof nested === 'string' && /^[0-9A-Z]{5}$/.test(nested)) return nested;
  if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
    return candidate.code;
  }
  return undefined;
}

/**
 * Runs `work` in a database transaction, retrying on serialization conflicts
 * with jittered backoff. Every stock, sale and payment mutation goes through here.
 * `work` must be idempotent with respect to retries (no external side effects).
 */
export async function withTransaction<T>(
  work: (tx: TxClient) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const {
    isolationLevel = Prisma.TransactionIsolationLevel.Serializable,
    maxRetries = 3,
    timeoutMs = 15_000,
    maxWaitMs = 5_000,
  } = options;

  for (let attempt = 1; ; attempt += 1) {
    try {
      let hooks: Array<() => void> = [];
      const result = await prisma.$transaction(
        (tx) => {
          hooks = [];
          afterCommitHooks.set(tx, hooks);
          return work(tx);
        },
        { isolationLevel, timeout: timeoutMs, maxWait: maxWaitMs },
      );
      runHooks(hooks);
      return result;
    } catch (error) {
      if (attempt > maxRetries || !isRetryableTransactionError(error)) throw error;
      const delay = Math.round(25 * 2 ** attempt + Math.random() * 50);
      logger.warn('Transaction conflict, retrying', { attempt, delayMs: delay });
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
