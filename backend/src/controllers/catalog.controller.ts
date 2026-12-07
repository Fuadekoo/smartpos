import type { Request, Response } from 'express';
import { brandService, taxCategoryService, unitService } from '../services/catalog.service.js';
import type { RequestContext } from '../types/auth.js';
import { sendCreated, sendNoContent, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import type { PaginationMeta } from '../utils/apiResponse.js';
import { getRequestContext } from '../utils/requestContext.js';

/** Shape shared by the brand, unit and tax category services. */
interface CatalogService<TList, TCreate, TUpdate, TDto> {
  list(query: TList): Promise<{ items: TDto[]; pagination: PaginationMeta }>;
  getById(id: string): Promise<TDto>;
  create(input: TCreate, ctx: RequestContext): Promise<TDto>;
  update(id: string, input: TUpdate, ctx: RequestContext): Promise<TDto>;
  delete(id: string, ctx: RequestContext): Promise<void>;
}

/**
 * Thin HTTP adapter around a catalog service. Inputs have already been
 * validated by the route's Zod schemas, so they are passed through as-is.
 */
function catalogController<TList, TCreate, TUpdate, TDto>(
  service: CatalogService<TList, TCreate, TUpdate, TDto>,
  label: string,
) {
  const id = (req: Request) => req.params.id as string;
  return {
    async list(req: Request, res: Response) {
      const { items, pagination } = await service.list(req.query as TList);
      sendPaginated(res, items, pagination);
    },
    async getById(req: Request, res: Response) {
      sendSuccess(res, await service.getById(id(req)));
    },
    async create(req: Request, res: Response) {
      sendCreated(
        res,
        await service.create(req.body as TCreate, getRequestContext(req)),
        `${label} created`,
      );
    },
    async update(req: Request, res: Response) {
      const dto = await service.update(id(req), req.body as TUpdate, getRequestContext(req));
      sendSuccess(res, dto, { message: `${label} updated` });
    },
    async delete(req: Request, res: Response) {
      await service.delete(id(req), getRequestContext(req));
      sendNoContent(res);
    },
  };
}

export const brandController = catalogController(brandService, 'Brand');
export const unitController = catalogController(unitService, 'Unit');
export const taxCategoryController = catalogController(taxCategoryService, 'Tax category');

export type CatalogController = ReturnType<typeof catalogController>;
