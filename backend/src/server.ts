import type { Server } from 'node:http';
import { createApp } from './app.js';
import { env, isProduction, sampleDataEnabled } from './config/env.js';
import { logger } from './config/logger.js';
import { startCardPaymentReconciliationJob } from './jobs/cardPaymentReconciliation.job.js';
import { startMaintenanceJob } from './jobs/maintenance.job.js';
import { cardPaymentService } from './services/cardPayment.service.js';
import {
  paymentConfig,
  reloadPaymentConfig,
  startPaymentConfigRefresh,
} from './services/payments/paymentConfig.js';
import { realtime } from './services/realtime.service.js';
import { getShutdownHooks } from './utils/lifecycle.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

function describePayments(): string {
  const c = paymentConfig();
  const from = c.source === 'database' ? 'Settings → Payments' : '.env';
  if (c.provider === 'disabled' && c.tapMode === 'disabled') return `disabled (${from})`;
  return `${c.provider}, tap to phone ${c.tapMode} (${c.environment}, from ${from})`;
}

function start(): Server {
  const app = createApp();
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(`${env.APP_NAME} listening`, {
      url: `http://localhost:${env.PORT}${env.API_PREFIX}`,
      docs: env.SWAGGER_ENABLED ? `http://localhost:${env.PORT}/api/docs` : 'disabled',
      environment: env.NODE_ENV,
      cardPayments: describePayments(),
    });
    if (isProduction && sampleDataEnabled) {
      logger.warn(
        'SEED_SAMPLE_DATA is on in production: the login page lists demo accounts and their password. Set SEED_SAMPLE_DATA=false for a live store.',
      );
    }
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      logger.error(`Port ${env.PORT} is already in use`);
    } else {
      logger.error('HTTP server error', { error });
    }
    process.exit(1);
  });

  // Slightly above typical load balancer idle timeouts to avoid 502s on keep-alive reuse.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  return server;
}

// Card payment settings saved in the database replace those in .env.
try {
  await reloadPaymentConfig();
} catch (error) {
  logger.error('Could not load the payment settings; using .env for now', { error });
}
startPaymentConfigRefresh();

const server = start();
realtime.attach(server);
startMaintenanceJob();
startCardPaymentReconciliationJob();
// Sandbox and production card data must never share a database.
cardPaymentService.assertDatabaseEnvironment().catch((error: unknown) => {
  logger.error('Card payment environment check failed', {
    error: error instanceof Error ? error.message : error,
  });
  void shutdown('paymentEnvironmentMismatch', 1);
});
let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down gracefully`);

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  // Close WebSocket connections first; they would otherwise keep the server open.
  await realtime.close().catch(() => undefined);

  // Stop accepting new connections; wait for in-flight requests.
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeIdleConnections();
  });

  for (const hook of getShutdownHooks()) {
    try {
      await hook();
    } catch (error) {
      logger.error('Shutdown hook failed', { error });
    }
  }

  logger.info('Shutdown complete');
  process.exit(exitCode);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { error: reason });
  void shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { error });
  void shutdown('uncaughtException', 1);
});
