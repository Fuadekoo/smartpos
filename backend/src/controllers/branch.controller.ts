import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { branchService } from '../services/branch.service.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type {
  createBranchSchema,
  listBranchesQuerySchema,
  updateBranchSchema,
} from '../validators/branch.validator.js';
import type { idParamSchema } from '../validators/common.validator.js';

type IdParams = { params: typeof idParamSchema };

export const branchController = {
  async list(req: ValidatedRequest<{ query: typeof listBranchesQuerySchema }>, res: Response) {
    const { items, pagination } = await branchService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await branchService.getById(req.params.id, requireUser(req)));
  },

  async create(req: ValidatedRequest<{ body: typeof createBranchSchema }>, res: Response) {
    sendCreated(
      res,
      await branchService.create(req.body, getRequestContext(req)),
      'Branch created',
    );
  },

  async update(
    req: ValidatedRequest<IdParams & { body: typeof updateBranchSchema }>,
    res: Response,
  ) {
    const branch = await branchService.update(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, branch, { message: 'Branch updated' });
  },

  async activate(req: ValidatedRequest<IdParams>, res: Response) {
    const branch = await branchService.setActive(
      req.params.id,
      true,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, branch, { message: 'Branch activated' });
  },

  async deactivate(req: ValidatedRequest<IdParams>, res: Response) {
    const branch = await branchService.setActive(
      req.params.id,
      false,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, branch, { message: 'Branch deactivated' });
  },
};
