import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import { inventoryController } from '../controllers/inventory.controller.js';
import { stockMovementController } from '../controllers/stockMovement.controller.js';
import { stockTransferController } from '../controllers/stockTransfer.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  adjustmentResponseSchema,
  alertsQuerySchema,
  batchResponseSchema,
  branchQuerySchema,
  cancelTransferSchema,
  createTransferSchema,
  inventoryItemResponseSchema,
  listAdjustmentsQuerySchema,
  listBatchesQuerySchema,
  listInventoryQuerySchema,
  listMovementsQuerySchema,
  listTransfersQuerySchema,
  movementResponseSchema,
  productStockParamsSchema,
  receiveTransferSchema,
  stockCountSchema,
  stockInSchema,
  stockOutSchema,
  transferResponseSchema,
  updateStockSettingsSchema,
  valuationQuerySchema,
} from '../validators/inventory.validator.js';

const P = PERMISSIONS;
const byId = { params: idParamSchema };
const byProduct = { params: productStockParamsSchema };

// --- /inventory -----------------------------------------------------------------
export const inventoryRouter = Router();
inventoryRouter.use(authenticate());

inventoryRouter.get(
  '/',
  requirePermission(P.INVENTORY_VIEW),
  ...validated({ query: listInventoryQuerySchema }, inventoryController.list),
);
inventoryRouter.get(
  '/alerts',
  requirePermission(P.INVENTORY_VIEW),
  ...validated({ query: alertsQuerySchema }, inventoryController.alerts),
);
inventoryRouter.get(
  '/valuation',
  requirePermission(P.INVENTORY_VIEW, P.REPORTS_FINANCIAL),
  ...validated({ query: valuationQuerySchema }, inventoryController.valuation),
);
inventoryRouter.get(
  '/batches',
  requirePermission(P.INVENTORY_VIEW),
  ...validated({ query: listBatchesQuerySchema }, inventoryController.batches),
);
inventoryRouter.get(
  '/products/:productId',
  requirePermission(P.INVENTORY_VIEW),
  ...validated({ ...byProduct, query: branchQuerySchema }, inventoryController.productStock),
);
inventoryRouter.patch(
  '/products/:productId',
  requirePermission(P.INVENTORY_ADJUST),
  ...validated(
    { ...byProduct, body: updateStockSettingsSchema },
    inventoryController.updateSettings,
  ),
);
inventoryRouter.post(
  '/stock-in',
  requirePermission(P.INVENTORY_ADJUST),
  ...validated({ body: stockInSchema }, inventoryController.stockIn),
);
inventoryRouter.post(
  '/stock-out',
  requirePermission(P.INVENTORY_ADJUST),
  ...validated({ body: stockOutSchema }, inventoryController.stockOut),
);
inventoryRouter.post(
  '/stock-count',
  requirePermission(P.INVENTORY_ADJUST),
  ...validated({ body: stockCountSchema }, inventoryController.stockCount),
);
inventoryRouter.get(
  '/adjustments',
  requirePermission(P.INVENTORY_VIEW),
  ...validated({ query: listAdjustmentsQuerySchema }, inventoryController.listAdjustments),
);
inventoryRouter.get(
  '/adjustments/:id',
  requirePermission(P.INVENTORY_VIEW),
  ...validated(byId, inventoryController.getAdjustment),
);

// --- /stock-transfers -------------------------------------------------------------
export const stockTransferRouter = Router();
stockTransferRouter.use(authenticate());

stockTransferRouter.get(
  '/',
  requirePermission(P.INVENTORY_VIEW),
  ...validated({ query: listTransfersQuerySchema }, stockTransferController.list),
);
stockTransferRouter.post(
  '/',
  requirePermission(P.INVENTORY_TRANSFER),
  ...validated({ body: createTransferSchema }, stockTransferController.create),
);
stockTransferRouter.get(
  '/:id',
  requirePermission(P.INVENTORY_VIEW),
  ...validated(byId, stockTransferController.getById),
);
stockTransferRouter.post(
  '/:id/dispatch',
  requirePermission(P.INVENTORY_TRANSFER),
  ...validated(byId, stockTransferController.dispatch),
);
stockTransferRouter.post(
  '/:id/receive',
  requirePermission(P.INVENTORY_TRANSFER),
  ...validated({ ...byId, body: receiveTransferSchema }, stockTransferController.receive),
);
stockTransferRouter.post(
  '/:id/cancel',
  requirePermission(P.INVENTORY_TRANSFER),
  ...validated({ ...byId, body: cancelTransferSchema }, stockTransferController.cancel),
);

// --- /stock-movements -------------------------------------------------------------
export const stockMovementRouter = Router();
stockMovementRouter.use(authenticate(), requirePermission(P.STOCK_MOVEMENTS_VIEW));
stockMovementRouter.get(
  '/',
  ...validated({ query: listMovementsQuerySchema }, stockMovementController.list),
);
stockMovementRouter.get('/:id', ...validated(byId, stockMovementController.getById));

// --- OpenAPI ----------------------------------------------------------------------
const inv = ['Inventory'];
documentRoute({
  method: 'get',
  path: '/inventory',
  tags: inv,
  summary: 'Stock levels for a branch',
  description:
    'One row per product (never-stocked products show 0). Filter by status: in_stock, low_stock, out_of_stock.',
  permissions: [P.INVENTORY_VIEW],
  request: { query: listInventoryQuerySchema },
  response: inventoryItemResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/inventory/alerts',
  tags: inv,
  summary: 'Low-stock, out-of-stock, expiring and expired alerts',
  permissions: [P.INVENTORY_VIEW],
  request: { query: alertsQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/inventory/valuation',
  tags: inv,
  summary: 'Inventory valuation (weighted average cost and retail value)',
  permissions: [P.INVENTORY_VIEW, P.REPORTS_FINANCIAL],
  request: { query: valuationQuerySchema },
});
documentRoute({
  method: 'get',
  path: '/inventory/batches',
  tags: inv,
  summary: 'Batches / lots with expiry dates',
  permissions: [P.INVENTORY_VIEW],
  request: { query: listBatchesQuerySchema },
  response: batchResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/inventory/products/{productId}',
  tags: inv,
  summary: "A product's stock in each branch, with batches",
  permissions: [P.INVENTORY_VIEW],
  request: { params: productStockParamsSchema, query: branchQuerySchema },
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/inventory/products/{productId}',
  tags: inv,
  summary: 'Set branch reorder level and shelf location',
  permissions: [P.INVENTORY_ADJUST],
  request: { params: productStockParamsSchema, body: updateStockSettingsSchema },
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/inventory/stock-in',
  tags: inv,
  summary: 'Add stock (opening balance, found goods, corrections)',
  description:
    'Batch-tracked products need a batch number (generated if omitted) and, if expiry-tracked, an expiry date.',
  permissions: [P.INVENTORY_ADJUST],
  request: { body: stockInSchema },
  response: adjustmentResponseSchema,
  status: 201,
});
documentRoute({
  method: 'post',
  path: '/inventory/stock-out',
  tags: inv,
  summary: 'Remove stock (damage, expiry, theft, loss)',
  description:
    'Without a batchId, batch-tracked stock is taken first-expiring-first-out. Fails with INSUFFICIENT_STOCK if not enough is on hand.',
  permissions: [P.INVENTORY_ADJUST],
  request: { body: stockOutSchema },
  response: adjustmentResponseSchema,
  status: 201,
});
documentRoute({
  method: 'post',
  path: '/inventory/stock-count',
  tags: inv,
  summary: 'Record a physical stock count',
  description:
    'Each line sets the counted quantity; the difference to the system quantity becomes an adjustment.',
  permissions: [P.INVENTORY_ADJUST],
  request: { body: stockCountSchema },
  response: adjustmentResponseSchema,
  status: 201,
});
documentRoute({
  method: 'get',
  path: '/inventory/adjustments',
  tags: inv,
  summary: 'Stock adjustment history',
  permissions: [P.INVENTORY_VIEW],
  request: { query: listAdjustmentsQuerySchema },
  response: adjustmentResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/inventory/adjustments/{id}',
  tags: inv,
  summary: 'Get a stock adjustment',
  permissions: [P.INVENTORY_VIEW],
  request: { params: idParamSchema },
  response: adjustmentResponseSchema,
  extraErrors: [404],
});

const trf = ['Stock transfers'];
documentRoute({
  method: 'get',
  path: '/stock-transfers',
  tags: trf,
  summary: 'List transfers from/to your branches',
  permissions: [P.INVENTORY_VIEW],
  request: { query: listTransfersQuerySchema },
  response: transferResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/stock-transfers',
  tags: trf,
  summary: 'Create a transfer between branches',
  permissions: [P.INVENTORY_TRANSFER],
  request: { body: createTransferSchema },
  response: transferResponseSchema,
  status: 201,
});
documentRoute({
  method: 'get',
  path: '/stock-transfers/{id}',
  tags: trf,
  summary: 'Get a transfer',
  permissions: [P.INVENTORY_VIEW],
  request: { params: idParamSchema },
  response: transferResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/stock-transfers/{id}/dispatch',
  tags: trf,
  summary: 'Dispatch: remove stock from the source branch',
  permissions: [P.INVENTORY_TRANSFER],
  request: { params: idParamSchema },
  response: transferResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/stock-transfers/{id}/receive',
  tags: trf,
  summary: 'Receive at the destination (full or partial)',
  description:
    'Stock arrives with its original batch, expiry and cost. Short-received quantities are recorded as shortage.',
  permissions: [P.INVENTORY_TRANSFER],
  request: { params: idParamSchema, body: receiveTransferSchema },
  response: transferResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/stock-transfers/{id}/cancel',
  tags: trf,
  summary: 'Cancel a draft, or return an in-transit transfer to the source',
  permissions: [P.INVENTORY_TRANSFER],
  request: { params: idParamSchema, body: cancelTransferSchema },
  response: transferResponseSchema,
  extraErrors: [404],
});

const mov = ['Stock movements'];
documentRoute({
  method: 'get',
  path: '/stock-movements',
  tags: mov,
  summary: 'Complete, immutable stock movement history',
  permissions: [P.STOCK_MOVEMENTS_VIEW],
  request: { query: listMovementsQuerySchema },
  response: movementResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/stock-movements/{id}',
  tags: mov,
  summary: 'Get a stock movement',
  permissions: [P.STOCK_MOVEMENTS_VIEW],
  request: { params: idParamSchema },
  response: movementResponseSchema,
  extraErrors: [404],
});
