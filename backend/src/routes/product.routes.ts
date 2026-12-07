import express, { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { productController } from '../controllers/product.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  createPriceSchema,
  createProductSchema,
  exportQuerySchema,
  importQuerySchema,
  importResultSchema,
  listProductsQuerySchema,
  lookupQuerySchema,
  priceParamsSchema,
  priceQuerySchema,
  productPriceResponseSchema,
  productResponseSchema,
  resolvedPriceResponseSchema,
  updatePriceSchema,
  updateProductSchema,
} from '../validators/product.validator.js';

export const productRouter = Router();
productRouter.use(authenticate());

const P = PERMISSIONS;
const byId = { params: idParamSchema };
// CSV gets a larger limit than the global 1 MB JSON parser; use CSV for big imports.
const csvBody = express.text({ type: ['text/csv', 'text/plain'], limit: '5mb' });

// Static paths first so they are not captured by "/:id".
productRouter.get(
  '/',
  requirePermission(P.PRODUCTS_VIEW),
  ...validated({ query: listProductsQuerySchema }, productController.list),
);
productRouter.get(
  '/lookup',
  requirePermission(P.PRODUCTS_VIEW),
  ...validated({ query: lookupQuerySchema }, productController.lookup),
);
productRouter.get(
  '/export',
  requirePermission(P.PRODUCTS_EXPORT),
  ...validated({ query: exportQuerySchema }, productController.export),
);
productRouter.get(
  '/import/template',
  requirePermission(P.PRODUCTS_IMPORT),
  productController.importTemplate,
);
productRouter.post(
  '/import',
  requirePermission(P.PRODUCTS_IMPORT),
  csvBody,
  ...validated({ query: importQuerySchema }, productController.import),
);
productRouter.post(
  '/',
  requirePermission(P.PRODUCTS_CREATE),
  ...validated({ body: createProductSchema }, productController.create),
);

productRouter.get(
  '/:id',
  requirePermission(P.PRODUCTS_VIEW),
  ...validated(byId, productController.getById),
);
productRouter.get(
  '/:id/price',
  requirePermission(P.PRODUCTS_VIEW),
  ...validated({ ...byId, query: priceQuerySchema }, productController.resolvePrice),
);
productRouter.patch(
  '/:id',
  requirePermission(P.PRODUCTS_UPDATE),
  ...validated({ ...byId, body: updateProductSchema }, productController.update),
);
productRouter.delete(
  '/:id',
  requirePermission(P.PRODUCTS_DELETE),
  ...validated(byId, productController.delete),
);
productRouter.post(
  '/:id/restore',
  requirePermission(P.PRODUCTS_DELETE),
  ...validated(byId, productController.restore),
);

productRouter.get(
  '/:id/prices',
  requirePermission(P.PRODUCTS_VIEW),
  ...validated(byId, productController.listPrices),
);
productRouter.post(
  '/:id/prices',
  requirePermission(P.PRODUCTS_UPDATE),
  ...validated({ ...byId, body: createPriceSchema }, productController.createPrice),
);
productRouter.patch(
  '/:id/prices/:priceId',
  requirePermission(P.PRODUCTS_UPDATE),
  ...validated(
    { params: priceParamsSchema, body: updatePriceSchema },
    productController.updatePrice,
  ),
);
productRouter.delete(
  '/:id/prices/:priceId',
  requirePermission(P.PRODUCTS_UPDATE),
  ...validated({ params: priceParamsSchema }, productController.deletePrice),
);

// --- OpenAPI ------------------------------------------------------------------
const tags = ['Products'];
documentRoute({
  method: 'get',
  path: '/products',
  tags,
  summary: 'List and search products',
  description:
    '`search` matches name (contains), SKU and barcode (prefix). Category filters include subcategories by default.',
  permissions: [P.PRODUCTS_VIEW],
  request: { query: listProductsQuerySchema },
  response: productResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/products/lookup',
  tags,
  summary: 'Scanner lookup by exact barcode, package barcode or SKU',
  description:
    'Returns the active product and its resolved unit price for the branch and quantity. When the code is the barcode of ' +
    'a sellable package (crate, carton…), `packaging` describes it with the price of one package and `quantity` counts ' +
    'packages (`price` and `stock` are then for the equivalent base units).',
  permissions: [P.PRODUCTS_VIEW],
  request: { query: lookupQuerySchema },
  response: z.object({
    product: productResponseSchema,
    price: resolvedPriceResponseSchema.omit({ productId: true, lineSubtotal: true }),
    packaging: z
      .object({
        id: z.uuid(),
        name: z.string(),
        factor: z.string(),
        barcode: z.string().nullable(),
        quantity: z.string().openapi({ description: 'Packages' }),
        price: z.string().openapi({ description: 'Price of one package' }),
        priceType: z.string(),
      })
      .nullable(),
    stock: z.object({ quantity: z.string(), available: z.boolean() }).nullable(),
  }),
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/products',
  tags,
  summary: 'Create a product',
  permissions: [P.PRODUCTS_CREATE],
  request: { body: createProductSchema },
  response: productResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'get',
  path: '/products/{id}',
  tags,
  summary: 'Get a product with its price lists',
  permissions: [P.PRODUCTS_VIEW],
  request: { params: idParamSchema },
  response: productResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/products/{id}/price',
  tags,
  summary: 'Resolve the unit price for a quantity, branch and customer type',
  permissions: [P.PRODUCTS_VIEW],
  request: { params: idParamSchema, query: priceQuerySchema },
  response: resolvedPriceResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/products/{id}',
  tags,
  summary: 'Update a product',
  description: 'Unit and batch tracking cannot change while the product has stock on hand.',
  permissions: [P.PRODUCTS_UPDATE],
  request: { params: idParamSchema, body: updateProductSchema },
  response: productResponseSchema,
  extraErrors: [404, 409],
});
documentRoute({
  method: 'delete',
  path: '/products/{id}',
  tags,
  summary: 'Delete or archive a product',
  description:
    'Products with stock, sales or purchase history are archived (soft-deleted); others are deleted.',
  permissions: [P.PRODUCTS_DELETE],
  request: { params: idParamSchema },
  response: z.object({ mode: z.enum(['soft', 'hard']) }),
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/products/{id}/restore',
  tags,
  summary: 'Restore an archived product',
  permissions: [P.PRODUCTS_DELETE],
  request: { params: idParamSchema },
  response: productResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/products/{id}/prices',
  tags,
  summary: "List a product's price lists",
  permissions: [P.PRODUCTS_VIEW],
  request: { params: idParamSchema },
  response: z.array(productPriceResponseSchema),
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/products/{id}/prices',
  tags,
  summary: 'Add a price (tier, wholesale, member, promotion or branch price)',
  permissions: [P.PRODUCTS_UPDATE],
  request: { params: idParamSchema, body: createPriceSchema },
  response: productPriceResponseSchema,
  status: 201,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/products/{id}/prices/{priceId}',
  tags,
  summary: 'Update a price',
  permissions: [P.PRODUCTS_UPDATE],
  request: { params: priceParamsSchema, body: updatePriceSchema },
  response: productPriceResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'delete',
  path: '/products/{id}/prices/{priceId}',
  tags,
  summary: 'Delete a price',
  permissions: [P.PRODUCTS_UPDATE],
  request: { params: priceParamsSchema },
  status: 204,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/products/import',
  tags,
  summary: 'Bulk import products (CSV or JSON)',
  description:
    'Send `text/csv` with a header row (see the template, up to 5 MB) or JSON `{ "rows": [...] }` (up to 1 MB). Max 5000 rows. ' +
    'All rows are validated first; if any row fails, nothing is saved and every error is returned with its row number. ' +
    'Category paths use `Parent > Child`.',
  permissions: [P.PRODUCTS_IMPORT],
  request: { query: importQuerySchema },
  response: importResultSchema,
  status: 201,
  extraErrors: [400],
});
documentRoute({
  method: 'get',
  path: '/products/import/template',
  tags,
  summary: 'Download the CSV import template',
  permissions: [P.PRODUCTS_IMPORT],
});
documentRoute({
  method: 'get',
  path: '/products/export',
  tags,
  summary: 'Export products (CSV or JSON) using the list filters',
  permissions: [P.PRODUCTS_EXPORT],
  request: { query: exportQuerySchema },
});
