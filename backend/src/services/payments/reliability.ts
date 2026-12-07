/**
 * Timeouts and retries for gateway calls.
 *
 * Rule: only idempotent READS (status checks) are retried. An authorization,
 * void or refund that times out is NOT repeated: its outcome is unknown and is
 * resolved later with a status check (reconciliation), so a customer is never
 * charged twice.
 */

export class GatewayTimeoutError extends Error {
  constructor(
    public readonly operation: string,
    public readonly timeoutMs: number,
  ) {
    super(`${operation} timed out after ${timeoutMs} ms`);
    this.name = 'GatewayTimeoutError';
  }
}

/** Rejects with GatewayTimeoutError if `promise` does not settle in time. */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  operation: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GatewayTimeoutError(operation, timeoutMs)), timeoutMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface RetryOptions {
  /** Retries after the first attempt. */
  retries: number;
  /** First delay; doubles each retry (with jitter). */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Return false to stop retrying (e.g. a 4xx that will never succeed). */
  shouldRetry?: (error: unknown) => boolean;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

/** Exponential backoff with full jitter. Use for status checks only. */
export async function retryWithBackoff<T>(
  operation: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const {
    retries,
    baseDelayMs = 500,
    maxDelayMs = 8_000,
    shouldRetry = () => true,
    sleep = defaultSleep,
    random = Math.random,
  } = options;
  let attempt = 0;
  for (;;) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error)) throw error;
      const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      await sleep(Math.round(ceiling / 2 + (random() * ceiling) / 2));
      attempt += 1;
    }
  }
}
