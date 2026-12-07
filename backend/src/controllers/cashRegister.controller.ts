import type { Request, Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { cashRegisterService } from '../services/cashRegister.service.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type {
  cashMovementSchema,
  closeShiftSchema,
  createRegisterSchema,
  listRegistersQuerySchema,
  listShiftsQuerySchema,
  openShiftSchema,
  shiftReportQuerySchema,
  updateRegisterSchema,
} from '../validators/cashRegister.validator.js';
import type { idParamSchema } from '../validators/common.validator.js';

type IdParams = { params: typeof idParamSchema };

export const cashRegisterController = {
  async listRegisters(
    req: ValidatedRequest<{ query: typeof listRegistersQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(res, await cashRegisterService.listRegisters(req.query, requireUser(req)));
  },
  async createRegister(
    req: ValidatedRequest<{ body: typeof createRegisterSchema }>,
    res: Response,
  ) {
    sendCreated(
      res,
      await cashRegisterService.createRegister(req.body, requireUser(req), getRequestContext(req)),
      'Cash register created',
    );
  },
  async updateRegister(
    req: ValidatedRequest<IdParams & { body: typeof updateRegisterSchema }>,
    res: Response,
  ) {
    const register = await cashRegisterService.updateRegister(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, register, { message: 'Cash register updated' });
  },
};

export const cashShiftController = {
  async open(req: ValidatedRequest<{ body: typeof openShiftSchema }>, res: Response) {
    sendCreated(
      res,
      await cashRegisterService.openShift(req.body, requireUser(req), getRequestContext(req)),
      'Shift opened',
    );
  },
  async current(req: Request, res: Response) {
    sendSuccess(res, await cashRegisterService.currentShift(requireUser(req)));
  },
  async list(req: ValidatedRequest<{ query: typeof listShiftsQuerySchema }>, res: Response) {
    const { items, pagination } = await cashRegisterService.listShifts(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },
  async report(
    req: ValidatedRequest<IdParams & { query: typeof shiftReportQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await cashRegisterService.report(
        req.params.id,
        req.query.includeTransactions,
        requireUser(req),
      ),
    );
  },
  async cashMovement(
    req: ValidatedRequest<IdParams & { body: typeof cashMovementSchema }>,
    res: Response,
  ) {
    const report = await cashRegisterService.cashMovement(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendCreated(res, report, req.body.type === 'CASH_IN' ? 'Cash added' : 'Cash withdrawn');
  },
  async close(req: ValidatedRequest<IdParams & { body: typeof closeShiftSchema }>, res: Response) {
    const report = await cashRegisterService.closeShift(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, report, { message: 'Shift closed' });
  },
};
