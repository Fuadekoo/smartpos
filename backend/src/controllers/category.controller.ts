import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { categoryService } from '../services/category.service.js';
import { sendCreated, sendNoContent, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext } from '../utils/requestContext.js';
import type {
  categoryTreeQuerySchema,
  createCategorySchema,
  listCategoriesQuerySchema,
  updateCategorySchema,
} from '../validators/category.validator.js';
import type { idParamSchema } from '../validators/common.validator.js';

type IdParams = { params: typeof idParamSchema };

export const categoryController = {
  async list(req: ValidatedRequest<{ query: typeof listCategoriesQuerySchema }>, res: Response) {
    const { items, pagination } = await categoryService.list(req.query);
    sendPaginated(res, items, pagination);
  },

  async tree(req: ValidatedRequest<{ query: typeof categoryTreeQuerySchema }>, res: Response) {
    sendSuccess(res, await categoryService.tree(req.query));
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await categoryService.getById(req.params.id));
  },

  async create(req: ValidatedRequest<{ body: typeof createCategorySchema }>, res: Response) {
    sendCreated(
      res,
      await categoryService.create(req.body, getRequestContext(req)),
      'Category created',
    );
  },

  async update(
    req: ValidatedRequest<IdParams & { body: typeof updateCategorySchema }>,
    res: Response,
  ) {
    const category = await categoryService.update(req.params.id, req.body, getRequestContext(req));
    sendSuccess(res, category, { message: 'Category updated' });
  },

  async delete(req: ValidatedRequest<IdParams>, res: Response) {
    await categoryService.delete(req.params.id, getRequestContext(req));
    sendNoContent(res);
  },
};
