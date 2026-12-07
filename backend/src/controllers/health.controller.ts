import type { Request, Response } from 'express';
import { healthService } from '../services/health.service.js';
import { sendSuccess } from '../utils/apiResponse.js';

export const healthController = {
  liveness(_req: Request, res: Response) {
    sendSuccess(res, healthService.getLiveness(), { message: 'Service is running' });
  },

  async readiness(_req: Request, res: Response) {
    const readiness = await healthService.getReadiness();
    const ready = readiness.status === 'ready';
    sendSuccess(res, readiness, {
      statusCode: ready ? 200 : 503,
      message: ready ? 'Service is ready' : 'Service is not ready',
    });
  },
};
