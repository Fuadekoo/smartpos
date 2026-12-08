import type { Request, Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { paymentSettingsService } from '../services/paymentSettings.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type {
  testPaymentSettingsSchema,
  updatePaymentSettingsSchema,
} from '../validators/paymentSettings.validator.js';

/** Settings with key status: never cached anywhere. */
function noStore(res: Response) {
  res.setHeader('Cache-Control', 'no-store');
}

export const paymentSettingsController = {
  async get(_req: Request, res: Response) {
    noStore(res);
    sendSuccess(res, await paymentSettingsService.get());
  },

  async update(req: ValidatedRequest<{ body: typeof updatePaymentSettingsSchema }>, res: Response) {
    noStore(res);
    sendSuccess(
      res,
      await paymentSettingsService.update(req.body, requireUser(req), getRequestContext(req)),
      { message: 'Payment settings saved' },
    );
  },

  async test(req: ValidatedRequest<{ body: typeof testPaymentSettingsSchema }>, res: Response) {
    noStore(res);
    sendSuccess(res, await paymentSettingsService.test(req.body));
  },
};
