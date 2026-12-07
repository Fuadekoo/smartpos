import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { permissionService } from '../services/permission.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import type { listPermissionsQuerySchema } from '../validators/role.validator.js';

type ListRequest = ValidatedRequest<{ query: typeof listPermissionsQuerySchema }>;

export const permissionController = {
  async list(req: ListRequest, res: Response) {
    sendSuccess(res, await permissionService.list(req.query.module));
  },

  async listGrouped(req: ListRequest, res: Response) {
    sendSuccess(res, await permissionService.listGrouped(req.query.module));
  },
};
