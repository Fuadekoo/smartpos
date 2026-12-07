import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { permissionController } from '../controllers/permission.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import {
  listPermissionsQuerySchema,
  permissionResponseSchema,
} from '../validators/role.validator.js';

export const permissionRouter = Router();
permissionRouter.use(authenticate(), requirePermission(PERMISSIONS.PERMISSIONS_VIEW));

permissionRouter.get(
  '/',
  ...validated({ query: listPermissionsQuerySchema }, permissionController.list),
);
permissionRouter.get(
  '/grouped',
  ...validated({ query: listPermissionsQuerySchema }, permissionController.listGrouped),
);

const tags = ['Permissions'];
documentRoute({
  method: 'get',
  path: '/permissions',
  tags,
  summary: 'List all permissions',
  permissions: [PERMISSIONS.PERMISSIONS_VIEW],
  request: { query: listPermissionsQuerySchema },
  response: z.array(permissionResponseSchema),
});
documentRoute({
  method: 'get',
  path: '/permissions/grouped',
  tags,
  summary: 'List permissions grouped by module',
  permissions: [PERMISSIONS.PERMISSIONS_VIEW],
  request: { query: listPermissionsQuerySchema },
  response: z.array(
    z.object({ module: z.string(), permissions: z.array(permissionResponseSchema) }),
  ),
});
