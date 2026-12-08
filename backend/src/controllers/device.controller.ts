import type { Request, Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { deviceService } from '../services/device.service.js';
import { sendCreated, sendNoContent, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  createPairingCodeSchema,
  heartbeatSchema,
  pairDeviceSchema,
  updateDeviceSchema,
} from '../validators/device.validator.js';

type IdParams = { params: typeof idParamSchema };

/** Live status: never cache. */
function noStore(res: Response) {
  res.setHeader('Cache-Control', 'no-store');
}

export const deviceController = {
  async list(req: Request, res: Response) {
    noStore(res);
    sendSuccess(res, await deviceService.list(requireUser(req)));
  },

  async get(req: ValidatedRequest<IdParams>, res: Response) {
    noStore(res);
    sendSuccess(res, await deviceService.get(req.params.id, requireUser(req)));
  },

  async createPairingCode(
    req: ValidatedRequest<{ body: typeof createPairingCodeSchema }>,
    res: Response,
  ) {
    noStore(res);
    sendCreated(
      res,
      await deviceService.createPairingCode(req.body, requireUser(req), getRequestContext(req)),
      'Type this code into the phone app',
    );
  },

  async pairingStatus(req: ValidatedRequest<IdParams>, res: Response) {
    noStore(res);
    sendSuccess(res, await deviceService.pairingStatus(req.params.id, requireUser(req)));
  },

  async pair(req: ValidatedRequest<{ body: typeof pairDeviceSchema }>, res: Response) {
    noStore(res);
    sendCreated(
      res,
      await deviceService.pair(req.body, requireUser(req), getRequestContext(req)),
      'Terminal connected',
    );
  },

  async heartbeat(req: ValidatedRequest<{ body: typeof heartbeatSchema }>, res: Response) {
    noStore(res);
    sendSuccess(
      res,
      await deviceService.heartbeat(req.body, requireUser(req), getRequestContext(req)),
    );
  },

  async update(
    req: ValidatedRequest<IdParams & { body: typeof updateDeviceSchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await deviceService.update(req.params.id, req.body, requireUser(req), getRequestContext(req)),
      { message: 'Terminal updated' },
    );
  },

  async remove(req: ValidatedRequest<IdParams>, res: Response) {
    await deviceService.remove(req.params.id, requireUser(req), getRequestContext(req));
    sendNoContent(res);
  },
};
