import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import { purchaseController } from '../controllers/purchase.controller.js';
import { supplierController } from '../controllers/supplier.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  createPurchaseSchema,
  listPurchasesQuerySchema,
  purchaseResponseSchema,
  purchaseReturnSchema,
  reasonSchema,
  receivePurchaseSchema,
  updatePurchaseSchema,
} from '../validators/purchase.validator.js';
import {
  createSupplierPaymentSchema,
  createSupplierSchema,
  listSupplierPaymentsQuerySchema,
  listSuppliersQuerySchema,
  statementQuerySchema,
  statementResponseSchema,
  supplierPaymentResponseSchema,
  supplierResponseSchema,
  updateSupplierSchema,
} from '../validators/supplier.validator.js';

const P = PERMISSIONS;
const byId = { params: idParamSchema };

// --- /suppliers --------------------------------------------------------------------
export const supplierRouter = Router();
supplierRouter.use(authenticate());
supplierRouter.get(
  '/',
  requirePermission(P.SUPPLIERS_VIEW),
  ...validated({ query: listSuppliersQuerySchema }, supplierController.list),
);
supplierRouter.post(
  '/',
  requirePermission(P.SUPPLIERS_MANAGE),
  ...validated({ body: createSupplierSchema }, supplierController.create),
);
supplierRouter.get(
  '/:id',
  requirePermission(P.SUPPLIERS_VIEW),
  ...validated(byId, supplierController.getById),
);
supplierRouter.patch(
  '/:id',
  requirePermission(P.SUPPLIERS_MANAGE),
  ...validated({ ...byId, body: updateSupplierSchema }, supplierController.update),
);
supplierRouter.delete(
  '/:id',
  requirePermission(P.SUPPLIERS_MANAGE),
  ...validated(byId, supplierController.delete),
);
supplierRouter.get(
  '/:id/statement',
  requirePermission(P.SUPPLIERS_VIEW),
  ...validated({ ...byId, query: statementQuerySchema }, supplierController.statement),
);
supplierRouter.get(
  '/:id/payments',
  requirePermission(P.SUPPLIERS_VIEW),
  ...validated(
    { ...byId, query: listSupplierPaymentsQuerySchema },
    supplierController.listPayments,
  ),
);
supplierRouter.post(
  '/:id/payments',
  requirePermission(P.SUPPLIER_PAYMENTS_MANAGE),
  ...validated({ ...byId, body: createSupplierPaymentSchema }, supplierController.createPayment),
);

// --- /purchases --------------------------------------------------------------------
export const purchaseRouter = Router();
purchaseRouter.use(authenticate());
purchaseRouter.get(
  '/',
  requirePermission(P.PURCHASES_VIEW),
  ...validated({ query: listPurchasesQuerySchema }, purchaseController.list),
);
purchaseRouter.post(
  '/',
  requirePermission(P.PURCHASES_CREATE),
  ...validated({ body: createPurchaseSchema }, purchaseController.create),
);
purchaseRouter.get(
  '/:id',
  requirePermission(P.PURCHASES_VIEW),
  ...validated(byId, purchaseController.getById),
);
purchaseRouter.patch(
  '/:id',
  requirePermission(P.PURCHASES_CREATE),
  ...validated({ ...byId, body: updatePurchaseSchema }, purchaseController.update),
);
purchaseRouter.post(
  '/:id/approve',
  requirePermission(P.PURCHASES_APPROVE),
  ...validated(byId, purchaseController.approve),
);
purchaseRouter.post(
  '/:id/cancel',
  requirePermission(P.PURCHASES_APPROVE),
  ...validated({ ...byId, body: reasonSchema }, purchaseController.cancel),
);
purchaseRouter.post(
  '/:id/close',
  requirePermission(P.PURCHASES_APPROVE),
  ...validated({ ...byId, body: reasonSchema }, purchaseController.close),
);
purchaseRouter.post(
  '/:id/receive',
  requirePermission(P.PURCHASES_RECEIVE),
  ...validated({ ...byId, body: receivePurchaseSchema }, purchaseController.receive),
);
purchaseRouter.post(
  '/:id/returns',
  requirePermission(P.PURCHASES_RETURN),
  ...validated({ ...byId, body: purchaseReturnSchema }, purchaseController.returnGoods),
);

// --- OpenAPI -------------------------------------------------------------------------
const sup = ['Suppliers'];
documentRoute({
  method: 'get',
  path: '/suppliers',
  tags: sup,
  summary: 'List suppliers',
  permissions: [P.SUPPLIERS_VIEW],
  request: { query: listSuppliersQuerySchema },
  response: supplierResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/suppliers',
  tags: sup,
  summary: 'Register a supplier',
  description: 'An opening balance is posted to the supplier account as the first statement line.',
  permissions: [P.SUPPLIERS_MANAGE],
  request: { body: createSupplierSchema },
  response: supplierResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'get',
  path: '/suppliers/{id}',
  tags: sup,
  summary: 'Get a supplier',
  permissions: [P.SUPPLIERS_VIEW],
  request: { params: idParamSchema },
  response: supplierResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/suppliers/{id}',
  tags: sup,
  summary: 'Update a supplier',
  permissions: [P.SUPPLIERS_MANAGE],
  request: { params: idParamSchema, body: updateSupplierSchema },
  response: supplierResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'delete',
  path: '/suppliers/{id}',
  tags: sup,
  summary: 'Delete or archive a supplier',
  description: 'Requires a zero balance. Suppliers with history are archived.',
  permissions: [P.SUPPLIERS_MANAGE],
  request: { params: idParamSchema },
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/suppliers/{id}/statement',
  tags: sup,
  summary: 'Supplier account statement',
  description: 'Credit = we owe more (goods received); debit = we owe less (payments, returns).',
  permissions: [P.SUPPLIERS_VIEW],
  request: { params: idParamSchema, query: statementQuerySchema },
  response: statementResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/suppliers/{id}/payments',
  tags: sup,
  summary: 'Payments made to a supplier',
  permissions: [P.SUPPLIERS_VIEW],
  request: { params: idParamSchema, query: listSupplierPaymentsQuerySchema },
  response: supplierPaymentResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/suppliers/{id}/payments',
  tags: sup,
  summary: 'Record a payment to a supplier',
  description:
    'Optionally applied to a purchase. Cash payments are taken from your open cash shift.',
  permissions: [P.SUPPLIER_PAYMENTS_MANAGE],
  request: { params: idParamSchema, body: createSupplierPaymentSchema },
  response: supplierPaymentResponseSchema,
  status: 201,
  extraErrors: [404],
});

const pur = ['Purchases'];
documentRoute({
  method: 'get',
  path: '/purchases',
  tags: pur,
  summary: 'Purchase orders and history',
  permissions: [P.PURCHASES_VIEW],
  request: { query: listPurchasesQuerySchema },
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/purchases',
  tags: pur,
  summary: 'Create a purchase order (draft)',
  description:
    'Totals are calculated on the server. Shipping, other charges and order discount are allocated into landed unit cost.',
  permissions: [P.PURCHASES_CREATE],
  request: { body: createPurchaseSchema },
  response: purchaseResponseSchema,
  status: 201,
});
documentRoute({
  method: 'get',
  path: '/purchases/{id}',
  tags: pur,
  summary: 'Purchase details with receipts, returns and payments',
  permissions: [P.PURCHASES_VIEW],
  request: { params: idParamSchema },
  response: purchaseResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/purchases/{id}',
  tags: pur,
  summary: 'Edit a draft purchase order',
  permissions: [P.PURCHASES_CREATE],
  request: { params: idParamSchema, body: updatePurchaseSchema },
  response: purchaseResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/purchases/{id}/approve',
  tags: pur,
  summary: 'Approve a draft (becomes an order)',
  permissions: [P.PURCHASES_APPROVE],
  request: { params: idParamSchema },
  response: purchaseResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/purchases/{id}/cancel',
  tags: pur,
  summary: 'Cancel an unreceived, unpaid order',
  permissions: [P.PURCHASES_APPROVE],
  request: { params: idParamSchema, body: reasonSchema },
  response: purchaseResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/purchases/{id}/close',
  tags: pur,
  summary: 'Close a partially received order',
  permissions: [P.PURCHASES_APPROVE],
  request: { params: idParamSchema, body: reasonSchema },
  response: purchaseResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/purchases/{id}/receive',
  tags: pur,
  summary: 'Receive goods (full or partial delivery)',
  description:
    'Creates a goods receipt (GRN), adds stock at landed cost (with batch/expiry for tracked products), updates the product ' +
    'purchase price and increases the supplier balance. Send an `Idempotency-Key` header to make retries safe.',
  permissions: [P.PURCHASES_RECEIVE],
  request: { params: idParamSchema, body: receivePurchaseSchema },
  response: purchaseResponseSchema,
  status: 201,
  extraErrors: [404, 409],
});
documentRoute({
  method: 'post',
  path: '/purchases/{id}/returns',
  tags: pur,
  summary: 'Return received goods to the supplier',
  description: 'Removes stock (expired batches allowed) and reduces the supplier balance.',
  permissions: [P.PURCHASES_RETURN],
  request: { params: idParamSchema, body: purchaseReturnSchema },
  response: purchaseResponseSchema,
  status: 201,
  extraErrors: [404],
});
