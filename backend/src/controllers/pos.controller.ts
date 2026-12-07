import type { Request, Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { posService } from '../services/pos.service.js';
import { posOfflineService } from '../services/posOffline.service.js';
import { AppError } from '../utils/AppError.js';
import { sendCreated, sendNoContent, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  cartItemParamsSchema,
  checkoutCartSchema,
  checkoutSchema,
  createCartSchema,
  holdCartSchema,
  lineInputSchema,
  listCartsQuerySchema,
  offlinePackQuerySchema,
  quoteSchema,
  updateCartItemSchema,
  updateCartSchema,
} from '../validators/pos.validator.js';

type IdParams = { params: typeof idParamSchema };
type ItemParams = { params: typeof cartItemParamsSchema };

/** Optional Idempotency-Key header (safe retries of checkout). */
function idempotencyKey(req: Pick<Request, 'get'>): string | null {
  const key = req.get('Idempotency-Key');
  if (key === undefined) return null;
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) {
    throw AppError.badRequest('Idempotency-Key must be 8-100 characters: letters, digits, . _ : -');
  }
  return key;
}

function sendCheckout(res: Response, result: { sale: unknown; replayed: boolean }) {
  res.setHeader('Idempotent-Replayed', String(result.replayed));
  if (result.replayed) {
    sendSuccess(res, result.sale, { message: 'Sale already completed (replayed)' });
  } else {
    sendCreated(res, result.sale, 'Sale completed');
  }
}

export const posController = {
  async quote(req: ValidatedRequest<{ body: typeof quoteSchema }>, res: Response) {
    sendSuccess(res, await posService.quote(req.body, requireUser(req)));
  },

  async offlinePack(
    req: ValidatedRequest<{ query: typeof offlinePackQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(res, await posOfflineService.pack(req.query, requireUser(req)));
  },

  async checkout(req: ValidatedRequest<{ body: typeof checkoutSchema }>, res: Response) {
    const result = await posService.checkout(
      req.body,
      idempotencyKey(req),
      requireUser(req),
      getRequestContext(req),
    );
    sendCheckout(res, result);
  },

  async listCarts(req: ValidatedRequest<{ query: typeof listCartsQuerySchema }>, res: Response) {
    const { items, pagination } = await posService.listCarts(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async createCart(req: ValidatedRequest<{ body: typeof createCartSchema }>, res: Response) {
    sendCreated(res, await posService.createCart(req.body, requireUser(req)), 'Cart created');
  },

  async getCart(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await posService.getCart(req.params.id, requireUser(req)));
  },

  async updateCart(
    req: ValidatedRequest<IdParams & { body: typeof updateCartSchema }>,
    res: Response,
  ) {
    sendSuccess(res, await posService.updateCart(req.params.id, req.body, requireUser(req)));
  },

  async addItem(req: ValidatedRequest<IdParams & { body: typeof lineInputSchema }>, res: Response) {
    sendSuccess(res, await posService.addItem(req.params.id, req.body, requireUser(req)), {
      message: 'Item added',
    });
  },

  async updateItem(
    req: ValidatedRequest<ItemParams & { body: typeof updateCartItemSchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await posService.updateItem(req.params.id, req.params.itemId, req.body, requireUser(req)),
    );
  },

  async removeItem(req: ValidatedRequest<ItemParams>, res: Response) {
    sendSuccess(
      res,
      await posService.removeItem(req.params.id, req.params.itemId, requireUser(req)),
      {
        message: 'Item removed',
      },
    );
  },

  async hold(req: ValidatedRequest<IdParams & { body: typeof holdCartSchema }>, res: Response) {
    sendSuccess(res, await posService.hold(req.params.id, req.body.label, requireUser(req)), {
      message: 'Sale held',
    });
  },

  async resume(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await posService.resume(req.params.id, requireUser(req)), {
      message: 'Sale resumed',
    });
  },

  async discard(req: ValidatedRequest<IdParams>, res: Response) {
    await posService.discard(req.params.id, requireUser(req), getRequestContext(req));
    sendNoContent(res);
  },

  async checkoutCart(
    req: ValidatedRequest<IdParams & { body: typeof checkoutCartSchema }>,
    res: Response,
  ) {
    const result = await posService.checkoutCart(
      req.params.id,
      req.body,
      idempotencyKey(req),
      requireUser(req),
      getRequestContext(req),
    );
    sendCheckout(res, result);
  },
};
