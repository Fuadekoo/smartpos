import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import { branchController } from '../controllers/branch.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import {
  branchResponseSchema,
  createBranchSchema,
  listBranchesQuerySchema,
  updateBranchSchema,
} from '../validators/branch.validator.js';
import { idParamSchema } from '../validators/common.validator.js';

export const branchRouter = Router();
branchRouter.use(authenticate());

const P = PERMISSIONS;
const byId = { params: idParamSchema };

branchRouter.get(
  '/',
  requirePermission(P.BRANCHES_VIEW),
  ...validated({ query: listBranchesQuerySchema }, branchController.list),
);
branchRouter.post(
  '/',
  requirePermission(P.BRANCHES_MANAGE),
  ...validated({ body: createBranchSchema }, branchController.create),
);
branchRouter.get(
  '/:id',
  requirePermission(P.BRANCHES_VIEW),
  ...validated(byId, branchController.getById),
);
branchRouter.patch(
  '/:id',
  requirePermission(P.BRANCHES_MANAGE),
  ...validated({ ...byId, body: updateBranchSchema }, branchController.update),
);
branchRouter.post(
  '/:id/activate',
  requirePermission(P.BRANCHES_MANAGE),
  ...validated(byId, branchController.activate),
);
branchRouter.post(
  '/:id/deactivate',
  requirePermission(P.BRANCHES_MANAGE),
  ...validated(byId, branchController.deactivate),
);

// --- OpenAPI ------------------------------------------------------------------
const tags = ['Branches'];
documentRoute({
  method: 'get',
  path: '/branches',
  tags,
  summary: 'List branches you can access',
  permissions: [P.BRANCHES_VIEW],
  request: { query: listBranchesQuerySchema },
  response: branchResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/branches',
  tags,
  summary: 'Create a branch',
  description: 'The manager (if given) is automatically granted access to the branch.',
  permissions: [P.BRANCHES_MANAGE],
  request: { body: createBranchSchema },
  response: branchResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'get',
  path: '/branches/{id}',
  tags,
  summary: 'Get a branch',
  permissions: [P.BRANCHES_VIEW],
  request: { params: idParamSchema },
  response: branchResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/branches/{id}',
  tags,
  summary: 'Update a branch',
  permissions: [P.BRANCHES_MANAGE],
  request: { params: idParamSchema, body: updateBranchSchema },
  response: branchResponseSchema,
  extraErrors: [404, 409],
});
documentRoute({
  method: 'post',
  path: '/branches/{id}/activate',
  tags,
  summary: 'Activate a branch',
  permissions: [P.BRANCHES_MANAGE],
  request: { params: idParamSchema },
  response: branchResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/branches/{id}/deactivate',
  tags,
  summary: 'Deactivate a branch',
  description:
    'Branches are never deleted. The last active branch, or one with open cash shifts, cannot be deactivated.',
  permissions: [P.BRANCHES_MANAGE],
  request: { params: idParamSchema },
  response: branchResponseSchema,
  extraErrors: [404],
});
