import { Router } from 'express';
import { healthController } from '../controllers/health.controller.js';
import { commonErrorResponses, registry, successResponse } from '../docs/registry.js';
import { healthStatusSchema, readinessStatusSchema } from '../validators/health.validator.js';

export const healthRouter = Router();

healthRouter.get('/', healthController.liveness);
healthRouter.get('/ready', healthController.readiness);

registry.registerPath({
  method: 'get',
  path: '/health',
  tags: ['Health'],
  summary: 'Liveness check',
  description: 'Returns 200 while the API process is running. Does not require authentication.',
  responses: {
    200: {
      description: 'Service is running',
      content: { 'application/json': { schema: successResponse(healthStatusSchema) } },
    },
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'get',
  path: '/health/ready',
  tags: ['Health'],
  summary: 'Readiness check',
  description: 'Checks database connectivity. Returns 503 when a dependency is unavailable.',
  responses: {
    200: {
      description: 'All dependencies are reachable',
      content: { 'application/json': { schema: successResponse(readinessStatusSchema) } },
    },
    503: {
      description: 'A dependency is unavailable',
      content: { 'application/json': { schema: successResponse(readinessStatusSchema) } },
    },
  },
});
