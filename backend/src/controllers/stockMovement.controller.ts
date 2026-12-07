import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { stockMovementService } from '../services/stockMovement.service.js';
import { sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type { listMovementsQuerySchema } from '../validators/inventory.validator.js';

export const stockMovementController = {
  async list(req: ValidatedRequest<{ query: typeof listMovementsQuerySchema }>, res: Response) {
    const { items, pagination } = await stockMovementService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<{ params: typeof idParamSchema }>, res: Response) {
    sendSuccess(res, await stockMovementService.getById(req.params.id, requireUser(req)));
  },
};
