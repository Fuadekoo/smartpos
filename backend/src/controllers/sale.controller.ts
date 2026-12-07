import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { saleService } from '../services/sale.service.js';
import { saleReturnService } from '../services/saleReturn.service.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  cancelSaleSchema,
  createReturnSchema,
  listPaymentsQuerySchema,
  listReturnsQuerySchema,
  listSalesQuerySchema,
  receiptQuerySchema,
} from '../validators/pos.validator.js';

type IdParams = { params: typeof idParamSchema };

export const saleController = {
  async list(req: ValidatedRequest<{ query: typeof listSalesQuerySchema }>, res: Response) {
    const { items, pagination } = await saleService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await saleService.getById(req.params.id, requireUser(req)));
  },

  async receipt(
    req: ValidatedRequest<IdParams & { query: typeof receiptQuerySchema }>,
    res: Response,
  ) {
    const receipt = await saleService.receipt(
      req.params.id,
      req.query.format,
      req.query.width,
      requireUser(req),
    );
    if (req.query.format === 'json') {
      sendSuccess(res, receipt.body);
      return;
    }
    res.type(receipt.contentType).send(receipt.body);
  },

  async cancel(req: ValidatedRequest<IdParams & { body: typeof cancelSaleSchema }>, res: Response) {
    const sale = await saleService.cancel(
      req.params.id,
      req.body.reason,
      req.body.authorization,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, sale, { message: 'Sale cancelled' });
  },

  async listPayments(
    req: ValidatedRequest<{ query: typeof listPaymentsQuerySchema }>,
    res: Response,
  ) {
    const { items, pagination } = await saleService.listPayments(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },
};

export const saleReturnController = {
  async create(req: ValidatedRequest<{ body: typeof createReturnSchema }>, res: Response) {
    const result = await saleReturnService.create(
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendCreated(res, result, 'Return processed');
  },

  async list(req: ValidatedRequest<{ query: typeof listReturnsQuerySchema }>, res: Response) {
    const { items, pagination } = await saleReturnService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await saleReturnService.getById(req.params.id, requireUser(req)));
  },
};
