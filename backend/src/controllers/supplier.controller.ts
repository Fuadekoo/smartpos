import type { Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { supplierService } from '../services/supplier.service.js';
import { sendCreated, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  createSupplierPaymentSchema,
  createSupplierSchema,
  listSupplierPaymentsQuerySchema,
  listSuppliersQuerySchema,
  statementQuerySchema,
  updateSupplierSchema,
} from '../validators/supplier.validator.js';

type IdParams = { params: typeof idParamSchema };

export const supplierController = {
  async list(req: ValidatedRequest<{ query: typeof listSuppliersQuerySchema }>, res: Response) {
    const { items, pagination } = await supplierService.list(req.query);
    sendPaginated(res, items, pagination);
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await supplierService.getById(req.params.id));
  },

  async create(req: ValidatedRequest<{ body: typeof createSupplierSchema }>, res: Response) {
    sendCreated(
      res,
      await supplierService.create(req.body, getRequestContext(req)),
      'Supplier created',
    );
  },

  async update(
    req: ValidatedRequest<IdParams & { body: typeof updateSupplierSchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await supplierService.update(req.params.id, req.body, getRequestContext(req)),
      {
        message: 'Supplier updated',
      },
    );
  },

  async delete(req: ValidatedRequest<IdParams>, res: Response) {
    const result = await supplierService.delete(req.params.id, getRequestContext(req));
    sendSuccess(res, result, {
      message: result.mode === 'soft' ? 'Supplier archived' : 'Supplier deleted',
    });
  },

  async statement(
    req: ValidatedRequest<IdParams & { query: typeof statementQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(res, await supplierService.statement(req.params.id, req.query));
  },

  async createPayment(
    req: ValidatedRequest<IdParams & { body: typeof createSupplierPaymentSchema }>,
    res: Response,
  ) {
    const payment = await supplierService.createPayment(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendCreated(res, payment, 'Payment recorded');
  },

  async listPayments(
    req: ValidatedRequest<IdParams & { query: typeof listSupplierPaymentsQuerySchema }>,
    res: Response,
  ) {
    const { items, pagination } = await supplierService.listPayments(req.params.id, req.query);
    sendPaginated(res, items, pagination);
  },
};
