import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import { expenseController } from '../controllers/expense.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  createExpenseCategorySchema,
  createExpenseSchema,
  expenseResponseSchema,
  listExpenseCategoriesQuerySchema,
  listExpensesQuerySchema,
  updateExpenseCategorySchema,
  updateExpenseSchema,
  voidExpenseSchema,
} from '../validators/expense.validator.js';

const P = PERMISSIONS;
const byId = { params: idParamSchema };

export const expenseRouter = Router();
expenseRouter.use(authenticate());
expenseRouter.get(
  '/',
  requirePermission(P.EXPENSES_VIEW),
  ...validated({ query: listExpensesQuerySchema }, expenseController.list),
);
expenseRouter.post(
  '/',
  requirePermission(P.EXPENSES_MANAGE),
  ...validated({ body: createExpenseSchema }, expenseController.create),
);
expenseRouter.get(
  '/:id',
  requirePermission(P.EXPENSES_VIEW),
  ...validated(byId, expenseController.getById),
);
expenseRouter.patch(
  '/:id',
  requirePermission(P.EXPENSES_MANAGE),
  ...validated({ ...byId, body: updateExpenseSchema }, expenseController.update),
);
expenseRouter.post(
  '/:id/void',
  requirePermission(P.EXPENSES_VOID),
  ...validated({ ...byId, body: voidExpenseSchema }, expenseController.void),
);

export const expenseCategoryRouter = Router();
expenseCategoryRouter.use(authenticate());
expenseCategoryRouter.get(
  '/',
  requirePermission(P.EXPENSES_VIEW),
  ...validated({ query: listExpenseCategoriesQuerySchema }, expenseController.listCategories),
);
expenseCategoryRouter.post(
  '/',
  requirePermission(P.EXPENSES_MANAGE),
  ...validated({ body: createExpenseCategorySchema }, expenseController.createCategory),
);
expenseCategoryRouter.patch(
  '/:id',
  requirePermission(P.EXPENSES_MANAGE),
  ...validated({ ...byId, body: updateExpenseCategorySchema }, expenseController.updateCategory),
);
expenseCategoryRouter.delete(
  '/:id',
  requirePermission(P.EXPENSES_MANAGE),
  ...validated(byId, expenseController.deleteCategory),
);

const tags = ['Expenses'];
documentRoute({
  method: 'get',
  path: '/expenses',
  tags,
  summary: 'List expenses with totals',
  permissions: [P.EXPENSES_VIEW],
  request: { query: listExpensesQuerySchema },
  response: expenseResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'post',
  path: '/expenses',
  tags,
  summary: 'Record an expense',
  description: 'Set paidFromCashDrawer to take the cash from your open cash shift.',
  permissions: [P.EXPENSES_MANAGE],
  request: { body: createExpenseSchema },
  response: expenseResponseSchema,
  status: 201,
});
documentRoute({
  method: 'get',
  path: '/expenses/{id}',
  tags,
  summary: 'Get an expense',
  permissions: [P.EXPENSES_VIEW],
  request: { params: idParamSchema },
  response: expenseResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'patch',
  path: '/expenses/{id}',
  tags,
  summary: 'Edit descriptive fields of an expense',
  description: 'Amount and payment method are fixed; void and re-enter to change them.',
  permissions: [P.EXPENSES_MANAGE],
  request: { params: idParamSchema, body: updateExpenseSchema },
  response: expenseResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/expenses/{id}/void',
  tags,
  summary: 'Void an expense',
  description: 'Cash paid from a still-open drawer is put back.',
  permissions: [P.EXPENSES_VOID],
  request: { params: idParamSchema, body: voidExpenseSchema },
  response: expenseResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'get',
  path: '/expense-categories',
  tags,
  summary: 'Expense categories',
  permissions: [P.EXPENSES_VIEW],
  request: { query: listExpenseCategoriesQuerySchema },
});
documentRoute({
  method: 'post',
  path: '/expense-categories',
  tags,
  summary: 'Create an expense category',
  permissions: [P.EXPENSES_MANAGE],
  request: { body: createExpenseCategorySchema },
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'patch',
  path: '/expense-categories/{id}',
  tags,
  summary: 'Update an expense category',
  permissions: [P.EXPENSES_MANAGE],
  request: { params: idParamSchema, body: updateExpenseCategorySchema },
  extraErrors: [404, 409],
});
documentRoute({
  method: 'delete',
  path: '/expense-categories/{id}',
  tags,
  summary: 'Delete an unused expense category',
  permissions: [P.EXPENSES_MANAGE],
  request: { params: idParamSchema },
  status: 204,
  extraErrors: [404, 409],
});
