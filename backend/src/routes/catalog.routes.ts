import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import {
  brandController,
  taxCategoryController,
  unitController,
  type CatalogController,
} from '../controllers/catalog.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission, requirePermission } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import {
  brandResponseSchema,
  createBrandSchema,
  createTaxCategorySchema,
  createUnitSchema,
  listBrandsQuerySchema,
  listTaxCategoriesQuerySchema,
  listUnitsQuerySchema,
  taxCategoryResponseSchema,
  unitResponseSchema,
  updateBrandSchema,
  updateTaxCategorySchema,
  updateUnitSchema,
} from '../validators/catalog.validator.js';
import { idParamSchema } from '../validators/common.validator.js';

interface CatalogRouteConfig {
  path: string; // e.g. "/brands"
  tag: string;
  label: string; // singular, e.g. "brand"
  controller: CatalogController;
  schemas: { list: z.ZodObject; create: z.ZodType; update: z.ZodType; response: z.ZodType };
}

const P = PERMISSIONS;

/** Standard CRUD router (+ OpenAPI docs) for a catalog reference resource. */
function buildCatalogRouter({ path, tag, label, controller, schemas }: CatalogRouteConfig): Router {
  const router = Router();
  const canView: RequestHandler = requireAnyPermission(P.PRODUCTS_VIEW, P.CATALOG_MANAGE);
  const canManage: RequestHandler = requirePermission(P.CATALOG_MANAGE);
  const byId = validate({ params: idParamSchema });

  router.use(authenticate());
  router.get('/', canView, validate({ query: schemas.list }), controller.list);
  router.post('/', canManage, validate({ body: schemas.create }), controller.create);
  router.get('/:id', canView, byId, controller.getById);
  router.patch(
    '/:id',
    canManage,
    validate({ params: idParamSchema, body: schemas.update }),
    controller.update,
  );
  router.delete('/:id', canManage, byId, controller.delete);

  const tags = [tag];
  documentRoute({
    method: 'get',
    path,
    tags,
    summary: `List ${tag.toLowerCase()}`,
    permissions: [P.PRODUCTS_VIEW],
    request: { query: schemas.list },
    response: schemas.response,
    paginated: true,
  });
  documentRoute({
    method: 'post',
    path,
    tags,
    summary: `Create a ${label}`,
    permissions: [P.CATALOG_MANAGE],
    request: { body: schemas.create },
    response: schemas.response,
    status: 201,
    extraErrors: [409],
  });
  documentRoute({
    method: 'get',
    path: `${path}/{id}`,
    tags,
    summary: `Get a ${label}`,
    permissions: [P.PRODUCTS_VIEW],
    request: { params: idParamSchema },
    response: schemas.response,
    extraErrors: [404],
  });
  documentRoute({
    method: 'patch',
    path: `${path}/{id}`,
    tags,
    summary: `Update a ${label}`,
    permissions: [P.CATALOG_MANAGE],
    request: { params: idParamSchema, body: schemas.update },
    response: schemas.response,
    extraErrors: [404, 409],
  });
  documentRoute({
    method: 'delete',
    path: `${path}/{id}`,
    tags,
    summary: `Delete an unused ${label}`,
    description: `A ${label} used by any product cannot be deleted; deactivate it instead.`,
    permissions: [P.CATALOG_MANAGE],
    request: { params: idParamSchema },
    status: 204,
    extraErrors: [404, 409],
  });
  return router;
}

export const brandRouter = buildCatalogRouter({
  path: '/brands',
  tag: 'Brands',
  label: 'brand',
  controller: brandController,
  schemas: {
    list: listBrandsQuerySchema,
    create: createBrandSchema,
    update: updateBrandSchema,
    response: brandResponseSchema,
  },
});

export const unitRouter = buildCatalogRouter({
  path: '/units',
  tag: 'Units',
  label: 'unit',
  controller: unitController,
  schemas: {
    list: listUnitsQuerySchema,
    create: createUnitSchema,
    update: updateUnitSchema,
    response: unitResponseSchema,
  },
});

export const taxCategoryRouter = buildCatalogRouter({
  path: '/tax-categories',
  tag: 'Tax categories',
  label: 'tax category',
  controller: taxCategoryController,
  schemas: {
    list: listTaxCategoriesQuerySchema,
    create: createTaxCategorySchema,
    update: updateTaxCategorySchema,
    response: taxCategoryResponseSchema,
  },
});
