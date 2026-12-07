import type { Request, Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { cardPaymentService } from '../services/cardPayment.service.js';
import { AppError } from '../utils/AppError.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  createCardPaymentSchema,
  listCardPaymentsQuerySchema,
  reversalSchema,
} from '../validators/cardPayment.validator.js';

type IdParams = { params: typeof idParamSchema };

/** Required: every card payment attempt carries a client-generated key. */
export function requiredIdempotencyKey(req: Pick<Request, 'get'>): string {
  const key = req.get('Idempotency-Key');
  if (!key || !/^[A-Za-z0-9._:-]{8,100}$/.test(key)) {
    throw AppError.badRequest(
      'An Idempotency-Key header (8-100 characters: letters, digits, . _ : -) is required',
    );
  }
  return key;
}

export const cardPaymentController = {
  async config(req: Request, res: Response) {
    sendSuccess(res, await cardPaymentService.config(requireUser(req)));
  },

  async captureContext(_req: Request, res: Response) {
    // Short-lived and single-use: never cache.
    res.setHeader('Cache-Control', 'no-store');
    sendSuccess(res, await cardPaymentService.captureContext());
  },

  async create(req: ValidatedRequest<{ body: typeof createCardPaymentSchema }>, res: Response) {
    const result = await cardPaymentService.create(
      req.body,
      requiredIdempotencyKey(req),
      requireUser(req),
      getRequestContext(req),
    );
    res.setHeader('Idempotent-Replayed', String(result.replayed));
    if (result.replayed) sendSuccess(res, result.payment, { message: 'Card payment (replayed)' });
    else sendCreated(res, result.payment, 'Card payment started');
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    sendSuccess(res, await cardPaymentService.getById(req.params.id, requireUser(req)));
  },

  async list(req: ValidatedRequest<{ query: typeof listCardPaymentsQuerySchema }>, res: Response) {
    const { items, pagination } = await cardPaymentService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async void(req: ValidatedRequest<IdParams & { body: typeof reversalSchema }>, res: Response) {
    const result = await cardPaymentService.void(
      req.params.id,
      req.body.reason,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, result, { message: 'Card payment voided' });
  },

  async refund(req: ValidatedRequest<IdParams & { body: typeof reversalSchema }>, res: Response) {
    const result = await cardPaymentService.refund(
      req.params.id,
      req.body.reason,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, result, { message: 'Card payment refunded' });
  },

  /** Gateway webhook: req.body is the raw Buffer (see app.ts). */
  async webhook(req: Request, res: Response) {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const result = await cardPaymentService.handleWebhook(raw, req.headers);
    sendSuccess(res, result);
  },
};
