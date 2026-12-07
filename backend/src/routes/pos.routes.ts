import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { posController } from '../controllers/pos.controller.js';
import { saleController, saleReturnController } from '../controllers/sale.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission, requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  cancelSaleSchema,
  cartItemParamsSchema,
  checkoutCartSchema,
  checkoutSchema,
  createCartSchema,
  createReturnSchema,
  holdCartSchema,
  lineInputSchema,
  listCartsQuerySchema,
  listPaymentsQuerySchema,
  listReturnsQuerySchema,
  listSalesQuerySchema,
  offlinePackQuerySchema,
  offlinePackResponseSchema,
  quoteResponseSchema,
  quoteSchema,
  receiptQuerySchema,
  saleResponseSchema,
  updateCartItemSchema,
  updateCartSchema,
} from '../validators/pos.validator.js';

const P = PERMISSIONS;
const byId = { params: idParamSchema };
const canViewSales = requireAnyPermission(P.SALES_VIEW, P.SALES_VIEW_ALL);

// --- /pos --------------------------------------------------------------------------
export const posRouter = Router();
posRouter.use(authenticate(), requirePermission(P.POS_SELL));

posRouter.post('/quote', ...validated({ body: quoteSchema }, posController.quote));
posRouter.get(
  '/offline-pack',
  ...validated({ query: offlinePackQuerySchema }, posController.offlinePack),
);
posRouter.post('/checkout', ...validated({ body: checkoutSchema }, posController.checkout));
posRouter.get('/carts', ...validated({ query: listCartsQuerySchema }, posController.listCarts));
posRouter.post('/carts', ...validated({ body: createCartSchema }, posController.createCart));
posRouter.get('/carts/:id', ...validated(byId, posController.getCart));
posRouter.patch(
  '/carts/:id',
  ...validated({ ...byId, body: updateCartSchema }, posController.updateCart),
);
posRouter.delete('/carts/:id', ...validated(byId, posController.discard));
posRouter.post(
  '/carts/:id/items',
  ...validated({ ...byId, body: lineInputSchema }, posController.addItem),
);
posRouter.patch(
  '/carts/:id/items/:itemId',
  ...validated(
    { params: cartItemParamsSchema, body: updateCartItemSchema },
    posController.updateItem,
  ),
);
posRouter.delete(
  '/carts/:id/items/:itemId',
  ...validated({ params: cartItemParamsSchema }, posController.removeItem),
);
posRouter.post(
  '/carts/:id/hold',
  ...validated({ ...byId, body: holdCartSchema }, posController.hold),
);
posRouter.post('/carts/:id/resume', ...validated(byId, posController.resume));
posRouter.post(
  '/carts/:id/checkout',
  ...validated({ ...byId, body: checkoutCartSchema }, posController.checkoutCart),
);

// --- /sales -------------------------------------------------------------------------
export const saleRouter = Router();
saleRouter.use(authenticate());
saleRouter.get(
  '/',
  canViewSales,
  ...validated({ query: listSalesQuerySchema }, saleController.list),
);
saleRouter.get('/:id', canViewSales, ...validated(byId, saleController.getById));
saleRouter.get(
  '/:id/receipt',
  canViewSales,
  ...validated({ ...byId, query: receiptQuerySchema }, saleController.receipt),
);
saleRouter.post(
  '/:id/cancel',
  requireAnyPermission(P.POS_SELL, P.SALES_CANCEL),
  ...validated({ ...byId, body: cancelSaleSchema }, saleController.cancel),
);

// --- /sale-returns -------------------------------------------------------------------
export const saleReturnRouter = Router();
saleReturnRouter.use(authenticate());
saleReturnRouter.post(
  '/',
  requireAnyPermission(P.POS_SELL, P.SALES_RETURN),
  ...validated({ body: createReturnSchema }, saleReturnController.create),
);
saleReturnRouter.get(
  '/',
  canViewSales,
  ...validated({ query: listReturnsQuerySchema }, saleReturnController.list),
);
saleReturnRouter.get('/:id', canViewSales, ...validated(byId, saleReturnController.getById));

// --- /payments -----------------------------------------------------------------------
export const paymentRouter = Router();
paymentRouter.use(authenticate(), canViewSales);
paymentRouter.get(
  '/',
  ...validated({ query: listPaymentsQuerySchema }, saleController.listPayments),
);

// --- OpenAPI --------------------------------------------------------------------------
const pos = ['POS'];
const idem =
  'Send an `Idempotency-Key` header (8-100 chars) to make retries safe: repeating the same key returns the original sale ' +
  '(`Idempotent-Replayed: true`) instead of charging again.';
documentRoute({
  method: 'post',
  path: '/pos/quote',
  tags: pos,
  summary: 'Price a basket (no changes saved)',
  description:
    'Server-side prices, discounts, tax and totals for a client-side cart, with stock availability. ' +
    'A line with `packagingId` (or a scanned package barcode) sells whole packages: `quantity` counts packages, ' +
    'the line is priced per package and stock is checked in base units (packages × factor). The same product may ' +
    'appear as a loose line and a package line.',
  permissions: [P.POS_SELL],
  request: { body: quoteSchema },
  response: quoteResponseSchema,
});
documentRoute({
  method: 'get',
  path: '/pos/offline-pack',
  tags: pos,
  summary: 'Catalog, prices and settings for selling offline',
  description:
    'Everything a till needs to keep selling while the server is unreachable: active products with packagings and ' +
    'branch stock, price rules (list, tiered, wholesale, member), active customers, tax mode and receipt details. ' +
    'Sales made offline are sent later to POST /pos/checkout with an Idempotency-Key; the server prices them again.',
  permissions: [P.POS_SELL],
  request: { query: offlinePackQuerySchema },
  response: offlinePackResponseSchema,
});
documentRoute({
  method: 'post',
  path: '/pos/checkout',
  tags: pos,
  summary: 'Complete a sale in one step',
  description:
    'Prices are recalculated on the server; payments must cover the server total. Stock is deducted atomically ' +
    `(fails with INSUFFICIENT_STOCK). ${idem}`,
  permissions: [P.POS_SELL],
  request: { body: checkoutSchema },
  response: saleResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'get',
  path: '/pos/carts',
  tags: pos,
  summary: 'Open and held carts',
  permissions: [P.POS_SELL],
  request: { query: listCartsQuerySchema },
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/pos/carts',
  tags: pos,
  summary: 'Start a cart',
  permissions: [P.POS_SELL],
  request: { body: createCartSchema },
  response: saleResponseSchema,
  status: 201,
});
documentRoute({
  method: 'get',
  path: '/pos/carts/{id}',
  tags: pos,
  summary: 'Get a cart',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema },
  response: saleResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/pos/carts/{id}',
  tags: pos,
  summary: 'Set customer, order discount or note',
  description: 'Discounts require pos:discount.',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema, body: updateCartSchema },
  response: saleResponseSchema,
});
documentRoute({
  method: 'delete',
  path: '/pos/carts/{id}',
  tags: pos,
  summary: 'Discard a cart',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema },
  status: 204,
});
documentRoute({
  method: 'post',
  path: '/pos/carts/{id}/items',
  tags: pos,
  summary: 'Add a product (by id or scanned code)',
  description: 'Adding the same product again increases its quantity.',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema, body: lineInputSchema },
  response: saleResponseSchema,
});
documentRoute({
  method: 'patch',
  path: '/pos/carts/{id}/items/{itemId}',
  tags: pos,
  summary: 'Change quantity or line discount',
  permissions: [P.POS_SELL],
  request: { params: cartItemParamsSchema, body: updateCartItemSchema },
  response: saleResponseSchema,
});
documentRoute({
  method: 'delete',
  path: '/pos/carts/{id}/items/{itemId}',
  tags: pos,
  summary: 'Remove a line',
  permissions: [P.POS_SELL],
  request: { params: cartItemParamsSchema },
  response: saleResponseSchema,
});
documentRoute({
  method: 'post',
  path: '/pos/carts/{id}/hold',
  tags: pos,
  summary: 'Park (hold) a sale',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema, body: holdCartSchema },
  response: saleResponseSchema,
});
documentRoute({
  method: 'post',
  path: '/pos/carts/{id}/resume',
  tags: pos,
  summary: 'Resume a held sale (re-priced)',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema },
  response: saleResponseSchema,
});
documentRoute({
  method: 'post',
  path: '/pos/carts/{id}/checkout',
  tags: pos,
  summary: 'Pay and complete a cart',
  description: idem,
  permissions: [P.POS_SELL],
  request: { params: idParamSchema, body: checkoutCartSchema },
  response: saleResponseSchema,
  status: 201,
  extraErrors: [409],
});

const sales = ['Sales'];
documentRoute({
  method: 'get',
  path: '/sales',
  tags: sales,
  summary: 'Sales history',
  description: 'Users with only sales:view see their own sales.',
  permissions: [P.SALES_VIEW],
  request: { query: listSalesQuerySchema },
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/sales/{id}',
  tags: sales,
  summary: 'Sale details',
  permissions: [P.SALES_VIEW],
  request: { params: idParamSchema },
  response: saleResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/sales/{id}/receipt',
  tags: sales,
  summary: 'Printable receipt (json, text for thermal printers, or html)',
  description:
    'JSON `lines`: a line sold as a package (crate, carton…) has `packaging: {name, factor}`, ' +
    '`quantity` in packages and `unitPrice` per package (`baseQuantity` = base units); ' +
    '`name` reads e.g. "Coca-Cola 330ml — Crate ×24" and `productName` is the plain product name.',
  permissions: [P.SALES_VIEW],
  request: { params: idParamSchema, query: receiptQuerySchema },
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/sales/{id}/cancel',
  tags: sales,
  summary: 'Cancel (void) a completed sale',
  description:
    'Restocks to the original batches, refunds payments, reverses credit and loyalty. Requires sales:cancel, or supervisor ' +
    'credentials in `authorization`.',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema, body: cancelSaleSchema },
  response: saleResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/sale-returns',
  tags: sales,
  summary: 'Return items and refund',
  description:
    'Refunds each line proportionally to what was paid. Resellable goods are restocked. On credit sales the refund first ' +
    'reduces the balance due. Requires sales:return, or supervisor credentials.',
  permissions: [P.POS_SELL],
  request: { body: createReturnSchema },
  status: 201,
});
documentRoute({
  method: 'get',
  path: '/sale-returns',
  tags: sales,
  summary: 'Returns history',
  permissions: [P.SALES_VIEW],
  request: { query: listReturnsQuerySchema },
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/sale-returns/{id}',
  tags: sales,
  summary: 'Return details',
  permissions: [P.SALES_VIEW],
  request: { params: idParamSchema },
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/payments',
  tags: sales,
  summary: 'Payments and refunds',
  permissions: [P.SALES_VIEW],
  request: { query: listPaymentsQuerySchema },
  response: z.object({ id: z.uuid(), method: z.string(), amount: z.string() }),
  paginated: true,
});
