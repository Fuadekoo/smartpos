import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import { userController } from '../controllers/user.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  adminResetPasswordSchema,
  createUserSchema,
  listUsersQuerySchema,
  updateUserSchema,
  userResponseSchema,
} from '../validators/user.validator.js';

export const userRouter = Router();
userRouter.use(authenticate());

const P = PERMISSIONS;
const byId = { params: idParamSchema };

userRouter.get(
  '/',
  requirePermission(P.USERS_VIEW),
  ...validated({ query: listUsersQuerySchema }, userController.list),
);
userRouter.post(
  '/',
  requirePermission(P.USERS_CREATE),
  ...validated({ body: createUserSchema }, userController.create),
);
userRouter.get('/:id', requirePermission(P.USERS_VIEW), ...validated(byId, userController.getById));
userRouter.patch(
  '/:id',
  requirePermission(P.USERS_UPDATE),
  ...validated({ ...byId, body: updateUserSchema }, userController.update),
);
userRouter.post(
  '/:id/activate',
  requirePermission(P.USERS_DEACTIVATE),
  ...validated(byId, userController.activate),
);
userRouter.post(
  '/:id/deactivate',
  requirePermission(P.USERS_DEACTIVATE),
  ...validated(byId, userController.deactivate),
);
userRouter.post(
  '/:id/reset-password',
  requirePermission(P.USERS_RESET_PASSWORD),
  ...validated({ ...byId, body: adminResetPasswordSchema }, userController.resetPassword),
);

// --- OpenAPI ------------------------------------------------------------------
const tags = ['Users'];

documentRoute({
  method: 'get',
  path: '/users',
  tags,
  summary: 'List users',
  description: 'Users without all-branch access only see users of their own branches.',
  permissions: [P.USERS_VIEW],
  request: { query: listUsersQuerySchema },
  response: userResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/users',
  tags,
  summary: 'Create a user',
  description: 'You can only assign roles and branches within your own permissions.',
  permissions: [P.USERS_CREATE],
  request: { body: createUserSchema },
  response: userResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'get',
  path: '/users/{id}',
  tags,
  summary: 'Get a user',
  permissions: [P.USERS_VIEW],
  request: { params: idParamSchema },
  response: userResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/users/{id}',
  tags,
  summary: 'Update a user (profile, role, branches)',
  permissions: [P.USERS_UPDATE],
  request: { params: idParamSchema, body: updateUserSchema },
  response: userResponseSchema,
  extraErrors: [404, 409],
});
documentRoute({
  method: 'post',
  path: '/users/{id}/activate',
  tags,
  summary: 'Activate a user',
  permissions: [P.USERS_DEACTIVATE],
  request: { params: idParamSchema },
  response: userResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/users/{id}/deactivate',
  tags,
  summary: 'Deactivate a user and revoke their sessions',
  permissions: [P.USERS_DEACTIVATE],
  request: { params: idParamSchema },
  response: userResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/users/{id}/reset-password',
  tags,
  summary: 'Set a temporary password for a user',
  description: 'Revokes their sessions; they must change the password at next login.',
  permissions: [P.USERS_RESET_PASSWORD],
  request: { params: idParamSchema, body: adminResetPasswordSchema },
  extraErrors: [404],
});
