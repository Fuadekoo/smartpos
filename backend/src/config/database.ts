import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { onShutdown } from '../utils/lifecycle.js';
import { env, isProduction } from './env.js';
import { logger } from './logger.js';

/**
 * Single PrismaClient for the whole process (Prisma 7 + node-postgres driver
 * adapter). Reused across hot reloads in development to avoid exhausting
 * PostgreSQL connections.
 */
function createPrismaClient() {
  const adapter = new PrismaPg({
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  });

  const client = new PrismaClient({
    adapter,
    // Query errors are not logged here: they propagate to the central error
    // handler, which logs genuine failures and maps expected ones (e.g. stock
    // constraint violations) to business errors without noise.
    log: [
      { level: 'warn', emit: 'event' },
      ...(env.LOG_SQL ? [{ level: 'query' as const, emit: 'event' as const }] : []),
    ],
  });

  client.$on('warn', (event) => logger.warn('Prisma warning', { message: event.message }));
  if (env.LOG_SQL) {
    client.$on('query', (event) =>
      logger.debug('SQL', { query: event.query, durationMs: event.duration }),
    );
  }
  return client;
}

export type DbClient = ReturnType<typeof createPrismaClient>;
/** Client handed to callbacks inside `prisma.$transaction(async (tx) => ...)`. */
export type TxClient = Prisma.TransactionClient;
/** Repositories accept either the root client or a transaction client. */
export type Db = DbClient | TxClient;

const globalForPrisma = globalThis as unknown as { prisma?: DbClient };

export const prisma: DbClient = globalForPrisma.prisma ?? createPrismaClient();
if (!isProduction) globalForPrisma.prisma = prisma;

onShutdown(async () => {
  await prisma.$disconnect();
  logger.info('Database connection closed');
});

/** Lightweight connectivity probe used by the readiness endpoint. */
export async function checkDatabaseConnection(): Promise<{ ok: boolean; latencyMs: number }> {
  const started = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, latencyMs: Math.round(performance.now() - started) };
  } catch (error) {
    logger.error('Database health check failed', { error });
    return { ok: false, latencyMs: Math.round(performance.now() - started) };
  }
}
