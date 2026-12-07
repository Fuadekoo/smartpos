import type { Request, Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { auditLogService } from '../services/auditLog.service.js';
import { settingsService } from '../services/settings.service.js';
import { sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type {
  listAuditLogsQuerySchema,
  settingBranchQuerySchema,
  settingKeyParamsSchema,
  updateSettingSchema,
} from '../validators/admin.validator.js';
import type { idParamSchema } from '../validators/common.validator.js';

type KeyParams = { params: typeof settingKeyParamsSchema };

export const settingsController = {
  async appearance(_req: Request, res: Response) {
    sendSuccess(res, await settingsService.get('appearance'));
  },
  async branding(_req: Request, res: Response) {
    const [profile, branding] = await Promise.all([
      settingsService.get('business.profile'),
      settingsService.get('branding'),
    ]);
    res.setHeader('Cache-Control', 'no-cache');
    sendSuccess(res, { name: profile.name, logo: branding.logo });
  },
  async list(req: Request, res: Response) {
    sendSuccess(res, await settingsService.list(requireUser(req)));
  },
  async get(
    req: ValidatedRequest<KeyParams & { query: typeof settingBranchQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(
      res,
      await settingsService.getOne(req.params.key, req.query.branchId, requireUser(req)),
    );
  },
  async update(
    req: ValidatedRequest<KeyParams & { body: typeof updateSettingSchema }>,
    res: Response,
  ) {
    const setting = await settingsService.update(
      req.params.key,
      req.body.value,
      req.body.branchId,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, setting, { message: 'Setting updated' });
  },
  async reset(
    req: ValidatedRequest<KeyParams & { query: typeof settingBranchQuerySchema }>,
    res: Response,
  ) {
    const setting = await settingsService.reset(
      req.params.key,
      req.query.branchId,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, setting, {
      message: req.query.branchId ? 'Branch override removed' : 'Setting reset to default',
    });
  },
};

export const auditLogController = {
  async list(req: ValidatedRequest<{ query: typeof listAuditLogsQuerySchema }>, res: Response) {
    const { items, pagination } = await auditLogService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },
  async getById(req: ValidatedRequest<{ params: typeof idParamSchema }>, res: Response) {
    sendSuccess(res, await auditLogService.getById(req.params.id, requireUser(req)));
  },
  async actions(req: Request, res: Response) {
    const outcome = req.query.outcome;
    sendSuccess(
      res,
      await auditLogService.actions(
        outcome === 'failure' || outcome === 'all' ? outcome : 'success',
      ),
    );
  },
};
