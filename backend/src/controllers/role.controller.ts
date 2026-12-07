import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { roleService } from '../services/role.service.js';
import { sendCreated, sendNoContent, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  createRoleSchema,
  listRolesQuerySchema,
  setRolePermissionsSchema,
  updateRoleSchema,
} from '../validators/role.validator.js';

type IdParams = { params: typeof idParamSchema };

export const roleController = {
  async list(req: ValidatedRequest<{ query: typeof listRolesQuerySchema }>, res: Response) {
    const { items, pagination } = await roleService.list(req.query);
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await roleService.getById(req.params.id));
  },

  async create(req: ValidatedRequest<{ body: typeof createRoleSchema }>, res: Response) {
    const role = await roleService.create(req.body, requireUser(req), getRequestContext(req));
    sendCreated(res, role, 'Role created');
  },

  async update(req: ValidatedRequest<IdParams & { body: typeof updateRoleSchema }>, res: Response) {
    const role = await roleService.update(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, role, { message: 'Role updated' });
  },

  async setPermissions(
    req: ValidatedRequest<IdParams & { body: typeof setRolePermissionsSchema }>,
    res: Response,
  ) {
    const role = await roleService.setPermissions(
      req.params.id,
      req.body.permissions,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, role, { message: 'Role permissions updated' });
  },

  async delete(req: ValidatedRequest<IdParams>, res: Response) {
    await roleService.delete(req.params.id, getRequestContext(req));
    sendNoContent(res);
  },
};
