import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { customerController } from '../controllers/customer.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  createCustomerPaymentSchema,
  createCustomerSchema,
  customerHistoryQuerySchema,
  customerResponseSchema,
  customerStatementQuerySchema,
  listCustomersQuerySchema,
  loyaltyAdjustSchema,
  updateCustomerSchema,
} from '../validators/customer.validator.js';

const P = PERMISSIONS;
const byId = { params: idParamSchema };
const history = { ...byId, query: customerHistoryQuerySchema };

export const customerRouter = Router();
customerRouter.use(authenticate());
customerRouter.get(
  '/',
  requirePermission(P.CUSTOMERS_VIEW),
  ...validated({ query: listCustomersQuerySchema }, customerController.list),
);
customerRouter.post(
  '/',
  requirePermission(P.CUSTOMERS_MANAGE),
  ...validated({ body: createCustomerSchema }, customerController.create),
);
customerRouter.get(
  '/:id',
  requirePermission(P.CUSTOMERS_VIEW),
  ...validated(byId, customerController.getById),
);
customerRouter.patch(
  '/:id',
  requirePermission(P.CUSTOMERS_MANAGE),
  ...validated({ ...byId, body: updateCustomerSchema }, customerController.update),
);
customerRouter.delete(
  '/:id',
  requirePermission(P.CUSTOMERS_MANAGE),
  ...validated(byId, customerController.delete),
);
customerRouter.get(
  '/:id/sales',
  requirePermission(P.CUSTOMERS_VIEW),
  ...validated(history, customerController.sales),
);
customerRouter.get(
  '/:id/statement',
  requirePermission(P.CUSTOMERS_VIEW),
  ...validated({ ...byId, query: customerStatementQuerySchema }, customerController.statement),
);
customerRouter.get(
  '/:id/payments',
  requirePermission(P.CUSTOMERS_VIEW),
  ...validated(history, customerController.listPayments),
);
customerRouter.post(
  '/:id/payments',
  requirePermission(P.CUSTOMER_PAYMENTS_MANAGE),
  ...validated({ ...byId, body: createCustomerPaymentSchema }, customerController.createPayment),
);
customerRouter.get(
  '/:id/loyalty',
  requirePermission(P.CUSTOMERS_VIEW),
  ...validated(history, customerController.loyalty),
);
customerRouter.post(
  '/:id/loyalty/adjust',
  requirePermission(P.CUSTOMERS_MANAGE),
  ...validated({ ...byId, body: loyaltyAdjustSchema }, customerController.adjustLoyalty),
);

const tags = ['Customers'];
documentRoute({
  method: 'get',
  path: '/customers',
  tags,
  summary: 'Search customers',
  description: 'Searches name, code, phone, TIN and loyalty card.',
  permissions: [P.CUSTOMERS_VIEW],
  request: { query: listCustomersQuerySchema },
  response: customerResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/customers',
  tags,
  summary: 'Register a customer',
  description: 'Credit limits and opening balances require customers:credit.',
  permissions: [P.CUSTOMERS_MANAGE],
  request: { body: createCustomerSchema },
  response: customerResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'get',
  path: '/customers/{id}',
  tags,
  summary: 'Customer profile with purchase statistics',
  permissions: [P.CUSTOMERS_VIEW],
  request: { params: idParamSchema },
  response: customerResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/customers/{id}',
  tags,
  summary: 'Update a customer',
  permissions: [P.CUSTOMERS_MANAGE],
  request: { params: idParamSchema, body: updateCustomerSchema },
  response: customerResponseSchema,
  extraErrors: [404, 409],
});
documentRoute({
  method: 'delete',
  path: '/customers/{id}',
  tags,
  summary: 'Delete or archive a customer (zero balance required)',
  permissions: [P.CUSTOMERS_MANAGE],
  request: { params: idParamSchema },
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/customers/{id}/sales',
  tags,
  summary: 'Purchase history',
  permissions: [P.CUSTOMERS_VIEW],
  request: { params: idParamSchema, query: customerHistoryQuerySchema },
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/customers/{id}/statement',
  tags,
  summary: 'Account statement',
  description: 'Debit = customer owes more (credit sales); credit = owes less (payments, returns).',
  permissions: [P.CUSTOMERS_VIEW],
  request: { params: idParamSchema, query: customerStatementQuerySchema },
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/customers/{id}/payments',
  tags,
  summary: 'Payments received from a customer',
  permissions: [P.CUSTOMERS_VIEW],
  request: { params: idParamSchema, query: customerHistoryQuerySchema },
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/customers/{id}/payments',
  tags,
  summary: 'Receive a customer payment',
  description:
    'Applied to the given sale or to the oldest unpaid credit sales; any remainder stays as store credit.',
  permissions: [P.CUSTOMER_PAYMENTS_MANAGE],
  request: { params: idParamSchema, body: createCustomerPaymentSchema },
  status: 201,
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/customers/{id}/loyalty',
  tags,
  summary: 'Loyalty points history',
  permissions: [P.CUSTOMERS_VIEW],
  request: { params: idParamSchema, query: customerHistoryQuerySchema },
  response: z.array(z.object({ type: z.string(), points: z.string() })),
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/customers/{id}/loyalty/adjust',
  tags,
  summary: 'Manually adjust loyalty points',
  permissions: [P.CUSTOMERS_MANAGE],
  request: { params: idParamSchema, body: loyaltyAdjustSchema },
  response: customerResponseSchema,
  extraErrors: [404],
});
