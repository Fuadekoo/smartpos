import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { customerService } from '../services/customer.service.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  createCustomerPaymentSchema,
  createCustomerSchema,
  customerHistoryQuerySchema,
  customerStatementQuerySchema,
  listCustomersQuerySchema,
  loyaltyAdjustSchema,
  updateCustomerSchema,
} from '../validators/customer.validator.js';

type IdParams = { params: typeof idParamSchema };
type History = ValidatedRequest<IdParams & { query: typeof customerHistoryQuerySchema }>;

export const customerController = {
  async list(req: ValidatedRequest<{ query: typeof listCustomersQuerySchema }>, res: Response) {
    const { items, pagination } = await customerService.list(req.query);
    sendPaginated(res, items, pagination);
  },
  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await customerService.getById(req.params.id));
  },
  async create(req: ValidatedRequest<{ body: typeof createCustomerSchema }>, res: Response) {
    sendCreated(
      res,
      await customerService.create(req.body, requireUser(req), getRequestContext(req)),
      'Customer created',
    );
  },
  async update(
    req: ValidatedRequest<IdParams & { body: typeof updateCustomerSchema }>,
    res: Response,
  ) {
    const customer = await customerService.update(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, customer, { message: 'Customer updated' });
  },
  async delete(req: ValidatedRequest<IdParams>, res: Response) {
    const result = await customerService.delete(req.params.id, getRequestContext(req));
    sendSuccess(res, result, {
      message: result.mode === 'soft' ? 'Customer archived' : 'Customer deleted',
    });
  },
  async sales(req: History, res: Response) {
    const { items, pagination } = await customerService.sales(
      req.params.id,
      req.query,
      requireUser(req),
    );
    sendPaginated(res, items, pagination);
  },
  async statement(
    req: ValidatedRequest<IdParams & { query: typeof customerStatementQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(res, await customerService.statement(req.params.id, req.query));
  },
  async createPayment(
    req: ValidatedRequest<IdParams & { body: typeof createCustomerPaymentSchema }>,
    res: Response,
  ) {
    const payment = await customerService.createPayment(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendCreated(res, payment, 'Payment received');
  },
  async listPayments(req: History, res: Response) {
    const { items, pagination } = await customerService.listPayments(req.params.id, req.query);
    sendPaginated(res, items, pagination);
  },
  async loyalty(req: History, res: Response) {
    const { balance, items, pagination } = await customerService.loyalty(req.params.id, req.query);
    sendSuccess(res, items, { meta: { balance, pagination } });
  },
  async adjustLoyalty(
    req: ValidatedRequest<IdParams & { body: typeof loyaltyAdjustSchema }>,
    res: Response,
  ) {
    const customer = await customerService.adjustLoyalty(
      req.params.id,
      req.body.points,
      req.body.note,
      getRequestContext(req),
    );
    sendSuccess(res, customer, { message: 'Loyalty points adjusted' });
  },
};
