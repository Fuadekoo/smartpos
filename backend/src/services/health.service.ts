import { checkDatabaseConnection } from '../config/database.js';
import { env } from '../config/env.js';
import type { HealthStatus, ReadinessStatus } from '../validators/health.validator.js';

export const healthService = {
  /** Liveness: the process is up and serving requests. */
  getLiveness(): HealthStatus {
    return {
      status: 'ok',
      environment: env.NODE_ENV,
      version: process.env.npm_package_version ?? '1.0.0',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  },

  /** Readiness: dependencies (PostgreSQL) are reachable, so traffic can be routed here. */
  async getReadiness(): Promise<ReadinessStatus> {
    const database = await checkDatabaseConnection();
    return {
      status: database.ok ? 'ready' : 'not_ready',
      checks: {
        database: { status: database.ok ? 'up' : 'down', latencyMs: database.latencyMs },
      },
      timestamp: new Date().toISOString(),
    };
  },
};
