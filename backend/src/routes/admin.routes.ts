import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { auditLogController, settingsController } from '../controllers/admin.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import {
  auditLogResponseSchema,
  listAuditLogsQuerySchema,
  settingBranchQuerySchema,
  settingKeyParamsSchema,
  settingResponseSchema,
  updateSettingSchema,
} from '../validators/admin.validator.js';
import { idParamSchema } from '../validators/common.validator.js';

const P = PERMISSIONS;
const byKey = { params: settingKeyParamsSchema };

// --- /settings ------------------------------------------------------------------------
export const settingsRouter = Router();
// Public: every screen (including the login page) needs the store's colours.
settingsRouter.get('/appearance', settingsController.appearance);
settingsRouter.get('/branding', settingsController.branding);
settingsRouter.use(authenticate());
settingsRouter.get('/', requirePermission(P.SETTINGS_VIEW), settingsController.list);
settingsRouter.get(
  '/:key',
  requirePermission(P.SETTINGS_VIEW),
  ...validated({ ...byKey, query: settingBranchQuerySchema }, settingsController.get),
);
settingsRouter.put(
  '/:key',
  requirePermission(P.SETTINGS_MANAGE),
  ...validated({ ...byKey, body: updateSettingSchema }, settingsController.update),
);
settingsRouter.delete(
  '/:key',
  requirePermission(P.SETTINGS_MANAGE),
  ...validated({ ...byKey, query: settingBranchQuerySchema }, settingsController.reset),
);

// --- /audit-logs ----------------------------------------------------------------------
export const auditLogRouter = Router();
auditLogRouter.use(authenticate(), requirePermission(P.AUDIT_LOGS_VIEW));
auditLogRouter.get('/', ...validated({ query: listAuditLogsQuerySchema }, auditLogController.list));
auditLogRouter.get('/actions', auditLogController.actions);
auditLogRouter.get('/:id', ...validated({ params: idParamSchema }, auditLogController.getById));

// --- OpenAPI ----------------------------------------------------------------------------
const st = ['Settings'];
documentRoute({
  method: 'get',
  path: '/settings/branding',
  tags: st,
  summary: "The store's name and logo (public)",
  description:
    'Trading name and logo (a data URL, or null for the default cart logo). Needs no sign-in so ' +
    'the login page can show it. Change the logo with PUT /settings/branding { value: { logo } }.',
  auth: false,
  response: z.object({ name: z.string(), logo: z.string().nullable() }),
});
documentRoute({
  method: 'get',
  path: '/settings/appearance',
  tags: st,
  summary: "The store's colours and layout (public)",
  description:
    'Brand, sidebar and background colours, active menu style, group icons and layout. ' +
    'Needs no sign-in so the login page can use them. Change it with PUT /settings/appearance.',
  auth: false,
  response: z.object({
    brandColor: z.string(),
    sidebarColor: z.string().nullable(),
    backgroundColor: z.string().nullable(),
    activeItem: z.enum(['subtle', 'solid']),
    groupIcons: z.boolean(),
    layout: z.enum(['inset', 'sidebar', 'floating']),
  }),
});
documentRoute({
  method: 'get',
  path: '/settings',
  tags: st,
  summary: 'All business settings with defaults and branch overrides',
  permissions: [P.SETTINGS_VIEW],
  response: z.array(settingResponseSchema.extend({ overrides: z.array(z.unknown()) })),
});
documentRoute({
  method: 'get',
  path: '/settings/{key}',
  tags: st,
  summary: 'Effective value of a setting (optionally for a branch)',
  permissions: [P.SETTINGS_VIEW],
  request: { params: settingKeyParamsSchema, query: settingBranchQuerySchema },
  response: settingResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'put',
  path: '/settings/{key}',
  tags: st,
  summary: 'Update a setting or set a branch override',
  description: "The value is validated against the setting's rules. Every change is audited.",
  permissions: [P.SETTINGS_MANAGE],
  request: { params: settingKeyParamsSchema, body: updateSettingSchema },
  response: settingResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'delete',
  path: '/settings/{key}',
  tags: st,
  summary: 'Remove a branch override, or reset the global value to its default',
  permissions: [P.SETTINGS_MANAGE],
  request: { params: settingKeyParamsSchema, query: settingBranchQuerySchema },
  response: settingResponseSchema,
  extraErrors: [404],
});

const au = ['Audit logs'];
documentRoute({
  method: 'get',
  path: '/audit-logs',
  tags: au,
  summary: 'Search the audit trail',
  description: 'Branch-limited users see entries for their branches only.',
  permissions: [P.AUDIT_LOGS_VIEW],
  request: { query: listAuditLogsQuerySchema },
  response: auditLogResponseSchema,
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/audit-logs/actions',
  tags: au,
  summary: 'Distinct action names (for filters)',
  permissions: [P.AUDIT_LOGS_VIEW],
  response: z.array(z.string()),
});
documentRoute({
  method: 'get',
  path: '/audit-logs/{id}',
  tags: au,
  summary: 'Get an audit entry',
  permissions: [P.AUDIT_LOGS_VIEW],
  request: { params: idParamSchema },
  response: auditLogResponseSchema,
  extraErrors: [404],
});
