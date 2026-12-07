import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { inventoryService } from '../services/inventory.service.js';
import { stockAdjustmentService } from '../services/stockAdjustment.service.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  alertsQuerySchema,
  branchQuerySchema,
  listAdjustmentsQuerySchema,
  listBatchesQuerySchema,
  listInventoryQuerySchema,
  productStockParamsSchema,
  stockCountSchema,
  stockInSchema,
  stockOutSchema,
  updateStockSettingsSchema,
  valuationQuerySchema,
} from '../validators/inventory.validator.js';

type ProductParams = { params: typeof productStockParamsSchema };

export const inventoryController = {
  async list(req: ValidatedRequest<{ query: typeof listInventoryQuerySchema }>, res: Response) {
    const { branchId, items, pagination } = await inventoryService.list(
      req.query,
      requireUser(req),
    );
    sendSuccess(res, items, { meta: { branchId, pagination } });
  },

  async productStock(
    req: ValidatedRequest<ProductParams & { query: typeof branchQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await inventoryService.productStock(
        req.params.productId,
        req.query.branchId,
        requireUser(req),
      ),
    );
  },

  async updateSettings(
    req: ValidatedRequest<ProductParams & { body: typeof updateStockSettingsSchema }>,
    res: Response,
  ) {
    const result = await inventoryService.updateSettings(
      req.params.productId,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, result, { message: 'Stock settings updated' });
  },

  async alerts(req: ValidatedRequest<{ query: typeof alertsQuerySchema }>, res: Response) {
    sendSuccess(res, await inventoryService.alerts(req.query, requireUser(req)));
  },

  async valuation(req: ValidatedRequest<{ query: typeof valuationQuerySchema }>, res: Response) {
    sendSuccess(res, await inventoryService.valuation(req.query.branchId, requireUser(req)));
  },

  async batches(req: ValidatedRequest<{ query: typeof listBatchesQuerySchema }>, res: Response) {
    const { items, pagination } = await inventoryService.listBatches(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async stockIn(req: ValidatedRequest<{ body: typeof stockInSchema }>, res: Response) {
    sendCreated(
      res,
      await stockAdjustmentService.stockIn(req.body, requireUser(req), getRequestContext(req)),
      'Stock added',
    );
  },

  async stockOut(req: ValidatedRequest<{ body: typeof stockOutSchema }>, res: Response) {
    sendCreated(
      res,
      await stockAdjustmentService.stockOut(req.body, requireUser(req), getRequestContext(req)),
      'Stock removed',
    );
  },

  async stockCount(req: ValidatedRequest<{ body: typeof stockCountSchema }>, res: Response) {
    sendCreated(
      res,
      await stockAdjustmentService.stockCount(req.body, requireUser(req), getRequestContext(req)),
      'Stock count recorded',
    );
  },

  async listAdjustments(
    req: ValidatedRequest<{ query: typeof listAdjustmentsQuerySchema }>,
    res: Response,
  ) {
    const { items, pagination } = await stockAdjustmentService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async getAdjustment(req: ValidatedRequest<{ params: typeof idParamSchema }>, res: Response) {
    sendSuccess(res, await stockAdjustmentService.getById(req.params.id, requireUser(req)));
  },
};
