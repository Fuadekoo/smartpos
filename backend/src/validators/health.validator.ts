import { z } from 'zod';
import '../docs/registry.js';

export const healthStatusSchema = z
  .object({
    status: z.literal('ok'),
    environment: z.enum(['development', 'test', 'production']),
    version: z.string(),
    uptimeSeconds: z.number().int(),
    timestamp: z.iso.datetime(),
  })
  .openapi('HealthStatus');

export const readinessStatusSchema = z
  .object({
    status: z.enum(['ready', 'not_ready']),
    checks: z.object({
      database: z.object({
        status: z.enum(['up', 'down']),
        latencyMs: z.number().int(),
      }),
    }),
    timestamp: z.iso.datetime(),
  })
  .openapi('ReadinessStatus');

export type HealthStatus = z.infer<typeof healthStatusSchema>;
export type ReadinessStatus = z.infer<typeof readinessStatusSchema>;
