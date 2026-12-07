import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { stockTransferService } from '../services/stockTransfer.service.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  cancelTransferSchema,
  createTransferSchema,
  listTransfersQuerySchema,
  receiveTransferSchema,
} from '../validators/inventory.validator.js';

type IdParams = { params: typeof idParamSchema };

export const stockTransferController = {
  async list(req: ValidatedRequest<{ query: typeof listTransfersQuerySchema }>, res: Response) {
    const { items, pagination } = await stockTransferService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await stockTransferService.getById(req.params.id, requireUser(req)));
  },

  async create(req: ValidatedRequest<{ body: typeof createTransferSchema }>, res: Response) {
    const transfer = await stockTransferService.create(
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendCreated(
      res,
      transfer,
      req.body.dispatch ? 'Transfer created and dispatched' : 'Transfer created',
    );
  },

  async dispatch(req: ValidatedRequest<IdParams>, res: Response) {
    const transfer = await stockTransferService.dispatch(
      req.params.id,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, transfer, { message: 'Transfer dispatched' });
  },

  async receive(
    req: ValidatedRequest<IdParams & { body: typeof receiveTransferSchema }>,
    res: Response,
  ) {
    const transfer = await stockTransferService.receive(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, transfer, { message: 'Transfer received' });
  },

  async cancel(
    req: ValidatedRequest<IdParams & { body: typeof cancelTransferSchema }>,
    res: Response,
  ) {
    const transfer = await stockTransferService.cancel(
      req.params.id,
      req.body.reason,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, transfer, { message: 'Transfer cancelled' });
  },
};
