import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { expenseService } from '../services/expense.service.js';
import { sendCreated, sendNoContent, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  createExpenseCategorySchema,
  createExpenseSchema,
  listExpenseCategoriesQuerySchema,
  listExpensesQuerySchema,
  updateExpenseCategorySchema,
  updateExpenseSchema,
  voidExpenseSchema,
} from '../validators/expense.validator.js';

type IdParams = { params: typeof idParamSchema };

export const expenseController = {
  async list(req: ValidatedRequest<{ query: typeof listExpensesQuerySchema }>, res: Response) {
    const { items, pagination, summary } = await expenseService.list(req.query, requireUser(req));
    sendSuccess(res, items, { meta: { pagination, summary } });
  },
  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await expenseService.getById(req.params.id, requireUser(req)));
  },
  async create(req: ValidatedRequest<{ body: typeof createExpenseSchema }>, res: Response) {
    sendCreated(
      res,
      await expenseService.create(req.body, requireUser(req), getRequestContext(req)),
      'Expense recorded',
    );
  },
  async update(
    req: ValidatedRequest<IdParams & { body: typeof updateExpenseSchema }>,
    res: Response,
  ) {
    const expense = await expenseService.update(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, expense, { message: 'Expense updated' });
  },
  async void(req: ValidatedRequest<IdParams & { body: typeof voidExpenseSchema }>, res: Response) {
    const expense = await expenseService.void(
      req.params.id,
      req.body.reason,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, expense, { message: 'Expense voided' });
  },
  async listCategories(
    req: ValidatedRequest<{ query: typeof listExpenseCategoriesQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(res, await expenseService.listCategories(req.query));
  },
  async createCategory(
    req: ValidatedRequest<{ body: typeof createExpenseCategorySchema }>,
    res: Response,
  ) {
    sendCreated(
      res,
      await expenseService.createCategory(req.body, getRequestContext(req)),
      'Category created',
    );
  },
  async updateCategory(
    req: ValidatedRequest<IdParams & { body: typeof updateExpenseCategorySchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await expenseService.updateCategory(req.params.id, req.body, getRequestContext(req)),
      { message: 'Category updated' },
    );
  },
  async deleteCategory(req: ValidatedRequest<IdParams>, res: Response) {
    await expenseService.deleteCategory(req.params.id, getRequestContext(req));
    sendNoContent(res);
  },
};
