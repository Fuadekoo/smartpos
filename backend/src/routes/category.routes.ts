import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { categoryController } from '../controllers/category.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission, requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import {
  categoryResponseSchema,
  categoryTreeNodeSchema,
  categoryTreeQuerySchema,
  createCategorySchema,
  listCategoriesQuerySchema,
  updateCategorySchema,
} from '../validators/category.validator.js';
import { idParamSchema } from '../validators/common.validator.js';

export const categoryRouter = Router();
categoryRouter.use(authenticate());

const P = PERMISSIONS;
const canView = requireAnyPermission(P.PRODUCTS_VIEW, P.CATALOG_MANAGE);
const canManage = requirePermission(P.CATALOG_MANAGE);
const byId = { params: idParamSchema };

categoryRouter.get(
  '/',
  canView,
  ...validated({ query: listCategoriesQuerySchema }, categoryController.list),
);
categoryRouter.get(
  '/tree',
  canView,
  ...validated({ query: categoryTreeQuerySchema }, categoryController.tree),
);
categoryRouter.post(
  '/',
  canManage,
  ...validated({ body: createCategorySchema }, categoryController.create),
);
categoryRouter.get('/:id', canView, ...validated(byId, categoryController.getById));
categoryRouter.patch(
  '/:id',
  canManage,
  ...validated({ ...byId, body: updateCategorySchema }, categoryController.update),
);
categoryRouter.delete('/:id', canManage, ...validated(byId, categoryController.delete));

// --- OpenAPI ------------------------------------------------------------------
const tags = ['Categories'];
documentRoute({
  method: 'get',
  path: '/categories',
  tags,
  summary: 'List categories (flat, paginated)',
  description: 'Use parentId=root for top-level categories or a category id for its subcategories.',
  permissions: [P.PRODUCTS_VIEW],
  request: { query: listCategoriesQuerySchema },
  response: categoryResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/categories/tree',
  tags,
  summary: 'Category tree with nested subcategories',
  permissions: [P.PRODUCTS_VIEW],
  request: { query: categoryTreeQuerySchema },
  response: z.array(categoryTreeNodeSchema),
});
documentRoute({
  method: 'post',
  path: '/categories',
  tags,
  summary: 'Create a category or subcategory',
  permissions: [P.CATALOG_MANAGE],
  request: { body: createCategorySchema },
  response: categoryResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'get',
  path: '/categories/{id}',
  tags,
  summary: 'Get a category',
  permissions: [P.PRODUCTS_VIEW],
  request: { params: idParamSchema },
  response: categoryResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/categories/{id}',
  tags,
  summary: 'Update or move a category',
  description: 'Moving a category under one of its own subcategories is rejected.',
  permissions: [P.CATALOG_MANAGE],
  request: { params: idParamSchema, body: updateCategorySchema },
  response: categoryResponseSchema,
  extraErrors: [404, 409],
});
documentRoute({
  method: 'delete',
  path: '/categories/{id}',
  tags,
  summary: 'Delete an empty category',
  description:
    'Only categories without products or subcategories can be deleted; deactivate otherwise.',
  permissions: [P.CATALOG_MANAGE],
  request: { params: idParamSchema },
  status: 204,
  extraErrors: [404, 409],
});
