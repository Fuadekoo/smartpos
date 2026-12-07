import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { userService } from '../services/user.service.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  adminResetPasswordSchema,
  createUserSchema,
  listUsersQuerySchema,
  updateUserSchema,
} from '../validators/user.validator.js';

type IdParams = { params: typeof idParamSchema };

export const userController = {
  async list(req: ValidatedRequest<{ query: typeof listUsersQuerySchema }>, res: Response) {
    const { items, pagination } = await userService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await userService.getById(req.params.id, requireUser(req)));
  },

  async create(req: ValidatedRequest<{ body: typeof createUserSchema }>, res: Response) {
    const user = await userService.create(req.body, requireUser(req), getRequestContext(req));
    sendCreated(res, user, 'User created');
  },

  async update(req: ValidatedRequest<IdParams & { body: typeof updateUserSchema }>, res: Response) {
    const user = await userService.update(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, user, { message: 'User updated' });
  },

  async activate(req: ValidatedRequest<IdParams>, res: Response) {
    const user = await userService.setActive(
      req.params.id,
      true,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, user, { message: 'User activated' });
  },

  async deactivate(req: ValidatedRequest<IdParams>, res: Response) {
    const user = await userService.setActive(
      req.params.id,
      false,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, user, { message: 'User deactivated and signed out' });
  },

  async resetPassword(
    req: ValidatedRequest<IdParams & { body: typeof adminResetPasswordSchema }>,
    res: Response,
  ) {
    await userService.adminResetPassword(
      req.params.id,
      req.body.newPassword,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, null, {
      message: 'Temporary password set. The user must change it at next login.',
    });
  },
};
