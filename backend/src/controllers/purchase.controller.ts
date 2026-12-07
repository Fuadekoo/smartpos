import type { Request, Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { goodsReceiptService } from '../services/goodsReceipt.service.js';
import { purchaseService } from '../services/purchase.service.js';
import { AppError } from '../utils/AppError.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  createPurchaseSchema,
  listPurchasesQuerySchema,
  purchaseReturnSchema,
  reasonSchema,
  receivePurchaseSchema,
  updatePurchaseSchema,
} from '../validators/purchase.validator.js';

type IdParams = { params: typeof idParamSchema };

function idempotencyKey(req: Pick<Request, 'get'>): string | null {
  const key = req.get('Idempotency-Key');
  if (key === undefined) return null;
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) {
    throw AppError.badRequest('Idempotency-Key must be 8-100 characters: letters, digits, . _ : -');
  }
  return key;
}

export const purchaseController = {
  async list(req: ValidatedRequest<{ query: typeof listPurchasesQuerySchema }>, res: Response) {
    const { items, pagination } = await purchaseService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await purchaseService.getById(req.params.id, requireUser(req)));
  },

  async create(req: ValidatedRequest<{ body: typeof createPurchaseSchema }>, res: Response) {
    sendCreated(
      res,
      await purchaseService.create(req.body, requireUser(req), getRequestContext(req)),
      'Purchase order created',
    );
  },

  async update(
    req: ValidatedRequest<IdParams & { body: typeof updatePurchaseSchema }>,
    res: Response,
  ) {
    const purchase = await purchaseService.update(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, purchase, { message: 'Purchase order updated' });
  },

  async approve(req: ValidatedRequest<IdParams>, res: Response) {
    const purchase = await purchaseService.approve(
      req.params.id,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, purchase, { message: 'Purchase order approved' });
  },

  async cancel(req: ValidatedRequest<IdParams & { body: typeof reasonSchema }>, res: Response) {
    const purchase = await purchaseService.cancel(
      req.params.id,
      req.body.reason,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, purchase, { message: 'Purchase order cancelled' });
  },

  async close(req: ValidatedRequest<IdParams & { body: typeof reasonSchema }>, res: Response) {
    const purchase = await purchaseService.close(
      req.params.id,
      req.body.reason,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, purchase, { message: 'Purchase order closed' });
  },

  async receive(
    req: ValidatedRequest<IdParams & { body: typeof receivePurchaseSchema }>,
    res: Response,
  ) {
    const result = await goodsReceiptService.receive(
      req.params.id,
      req.body,
      idempotencyKey(req),
      requireUser(req),
      getRequestContext(req),
    );
    res.setHeader('Idempotent-Replayed', String(result.replayed));
    if (result.replayed)
      sendSuccess(res, result.purchase, { message: 'Delivery already recorded (replayed)' });
    else sendCreated(res, result.purchase, 'Goods received');
  },

  async returnGoods(
    req: ValidatedRequest<IdParams & { body: typeof purchaseReturnSchema }>,
    res: Response,
  ) {
    const purchase = await goodsReceiptService.returnGoods(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendCreated(res, purchase, 'Goods returned to supplier');
  },
};
