import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { tapToPhoneService } from '../services/tapToPhone.service.js';
import { sendCreated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  claimTapPaymentSchema,
  deviceConfigQuerySchema,
  payCardSchema,
  pendingTapPaymentsQuerySchema,
  tapResultSchema,
  verifyCardPaymentSchema,
} from '../validators/tapToPhone.validator.js';
import { requiredIdempotencyKey } from './cardPayment.controller.js';

type IdParams = { params: typeof idParamSchema };

/** Payment state changes every second: never cache. */
function noStore(res: Response) {
  res.setHeader('Cache-Control', 'no-store');
}

export const tapToPhoneController = {
  async payCard(req: ValidatedRequest<IdParams & { body: typeof payCardSchema }>, res: Response) {
    const result = await tapToPhoneService.payCard(
      req.params.id,
      req.body,
      requiredIdempotencyKey(req),
      requireUser(req),
      getRequestContext(req),
    );
    res.setHeader('Idempotent-Replayed', String(result.replayed));
    const data = { paymentId: result.payment.id, ...result.payment };
    if (result.replayed) sendSuccess(res, data, { message: 'Card payment (replayed)' });
    else sendCreated(res, data, 'Waiting for the phone');
  },

  async deviceConfig(
    req: ValidatedRequest<{ query: typeof deviceConfigQuerySchema }>,
    res: Response,
  ) {
    noStore(res);
    sendSuccess(
      res,
      await tapToPhoneService.deviceConfig(
        req.query.deviceId,
        requireUser(req),
        getRequestContext(req),
      ),
    );
  },

  async pending(
    req: ValidatedRequest<{ query: typeof pendingTapPaymentsQuerySchema }>,
    res: Response,
  ) {
    noStore(res);
    sendSuccess(
      res,
      await tapToPhoneService.pending(req.query, requireUser(req), getRequestContext(req)),
    );
  },

  async claim(
    req: ValidatedRequest<IdParams & { body: typeof claimTapPaymentSchema }>,
    res: Response,
  ) {
    noStore(res);
    sendSuccess(
      res,
      await tapToPhoneService.claim(
        req.params.id,
        req.body,
        requireUser(req),
        getRequestContext(req),
      ),
    );
  },

  async result(req: ValidatedRequest<IdParams & { body: typeof tapResultSchema }>, res: Response) {
    noStore(res);
    const result = await tapToPhoneService.reportResult(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    res.setHeader('Idempotent-Replayed', String(result.replayed));
    sendSuccess(res, result.payment);
  },

  async cancel(req: ValidatedRequest<IdParams>, res: Response) {
    noStore(res);
    sendSuccess(res, await tapToPhoneService.cancel(req.params.id, requireUser(req)), {
      message: 'Card payment cancelled',
    });
  },

  async getStatus(req: ValidatedRequest<IdParams>, res: Response) {
    noStore(res);
    sendSuccess(res, await tapToPhoneService.getStatus(req.params.id, requireUser(req)));
  },

  async verify(
    req: ValidatedRequest<IdParams & { body: typeof verifyCardPaymentSchema }>,
    res: Response,
  ) {
    const result = await tapToPhoneService.verify(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, result, { message: 'Card payment checked' });
  },
};
