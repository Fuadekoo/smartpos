import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import { roleController } from '../controllers/role.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  createRoleSchema,
  listRolesQuerySchema,
  roleResponseSchema,
  setRolePermissionsSchema,
  updateRoleSchema,
} from '../validators/role.validator.js';

export const roleRouter = Router();
roleRouter.use(authenticate());

const P = PERMISSIONS;
const byId = { params: idParamSchema };

roleRouter.get(
  '/',
  requirePermission(P.ROLES_VIEW),
  ...validated({ query: listRolesQuerySchema }, roleController.list),
);
roleRouter.post(
  '/',
  requirePermission(P.ROLES_MANAGE),
  ...validated({ body: createRoleSchema }, roleController.create),
);
roleRouter.get('/:id', requirePermission(P.ROLES_VIEW), ...validated(byId, roleController.getById));
roleRouter.patch(
  '/:id',
  requirePermission(P.ROLES_MANAGE),
  ...validated({ ...byId, body: updateRoleSchema }, roleController.update),
);
roleRouter.put(
  '/:id/permissions',
  requirePermission(P.ROLES_MANAGE),
  ...validated({ ...byId, body: setRolePermissionsSchema }, roleController.setPermissions),
);
roleRouter.delete(
  '/:id',
  requirePermission(P.ROLES_MANAGE),
  ...validated(byId, roleController.delete),
);

// --- OpenAPI ------------------------------------------------------------------
const tags = ['Roles'];

documentRoute({
  method: 'get',
  path: '/roles',
  tags,
  summary: 'List roles',
  permissions: [P.ROLES_VIEW],
  request: { query: listRolesQuerySchema },
  response: roleResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/roles',
  tags,
  summary: 'Create a custom role',
  description: 'You can only grant permissions you hold yourself.',
  permissions: [P.ROLES_MANAGE],
  request: { body: createRoleSchema },
  response: roleResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'get',
  path: '/roles/{id}',
  tags,
  summary: 'Get a role with its permissions',
  permissions: [P.ROLES_VIEW],
  request: { params: idParamSchema },
  response: roleResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/roles/{id}',
  tags,
  summary: 'Update a role (system roles cannot be renamed)',
  permissions: [P.ROLES_MANAGE],
  request: { params: idParamSchema, body: updateRoleSchema },
  response: roleResponseSchema,
  extraErrors: [404, 409],
});
documentRoute({
  method: 'put',
  path: '/roles/{id}/permissions',
  tags,
  summary: "Replace a role's permissions",
  description: 'ADMIN always has every permission and cannot be edited.',
  permissions: [P.ROLES_MANAGE],
  request: { params: idParamSchema, body: setRolePermissionsSchema },
  response: roleResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'delete',
  path: '/roles/{id}',
  tags,
  summary: 'Delete a custom role with no users',
  permissions: [P.ROLES_MANAGE],
  request: { params: idParamSchema },
  status: 204,
  extraErrors: [404, 409],
});
