import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import {
  cashRegisterController,
  cashShiftController,
} from '../controllers/cashRegister.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission, requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import {
  cashMovementSchema,
  closeShiftSchema,
  createRegisterSchema,
  listRegistersQuerySchema,
  listShiftsQuerySchema,
  openShiftSchema,
  registerResponseSchema,
  shiftReportQuerySchema,
  shiftReportResponseSchema,
  updateRegisterSchema,
} from '../validators/cashRegister.validator.js';
import { idParamSchema } from '../validators/common.validator.js';
import { z } from 'zod';

const P = PERMISSIONS;
const byId = { params: idParamSchema };
const shiftAccess = requireAnyPermission(P.CASH_SHIFTS_OPERATE, P.CASH_SHIFTS_MANAGE);

export const cashRegisterRouter = Router();
cashRegisterRouter.use(authenticate());
cashRegisterRouter.get(
  '/',
  requirePermission(P.CASH_REGISTERS_VIEW),
  ...validated({ query: listRegistersQuerySchema }, cashRegisterController.listRegisters),
);
cashRegisterRouter.post(
  '/',
  requirePermission(P.CASH_REGISTERS_MANAGE),
  ...validated({ body: createRegisterSchema }, cashRegisterController.createRegister),
);
cashRegisterRouter.patch(
  '/:id',
  requirePermission(P.CASH_REGISTERS_MANAGE),
  ...validated({ ...byId, body: updateRegisterSchema }, cashRegisterController.updateRegister),
);

export const cashShiftRouter = Router();
cashShiftRouter.use(authenticate(), shiftAccess);
cashShiftRouter.post('/open', ...validated({ body: openShiftSchema }, cashShiftController.open));
cashShiftRouter.get('/current', cashShiftController.current);
cashShiftRouter.get('/', ...validated({ query: listShiftsQuerySchema }, cashShiftController.list));
cashShiftRouter.get(
  '/:id',
  ...validated({ ...byId, query: shiftReportQuerySchema }, cashShiftController.report),
);
cashShiftRouter.post(
  '/:id/cash-movements',
  ...validated({ ...byId, body: cashMovementSchema }, cashShiftController.cashMovement),
);
cashShiftRouter.post(
  '/:id/close',
  ...validated({ ...byId, body: closeShiftSchema }, cashShiftController.close),
);

const reg = ['Cash registers'];
documentRoute({
  method: 'get',
  path: '/cash-registers',
  tags: reg,
  summary: 'Registers with their open shift',
  permissions: [P.CASH_REGISTERS_VIEW],
  request: { query: listRegistersQuerySchema },
  response: z.array(registerResponseSchema),
});
documentRoute({
  method: 'post',
  path: '/cash-registers',
  tags: reg,
  summary: 'Create a cash register',
  permissions: [P.CASH_REGISTERS_MANAGE],
  request: { body: createRegisterSchema },
  response: registerResponseSchema,
  status: 201,
  extraErrors: [409],
});
documentRoute({
  method: 'patch',
  path: '/cash-registers/{id}',
  tags: reg,
  summary: 'Update or deactivate a register',
  permissions: [P.CASH_REGISTERS_MANAGE],
  request: { params: idParamSchema, body: updateRegisterSchema },
  response: registerResponseSchema,
  extraErrors: [404],
});

const sh = ['Cash shifts'];
documentRoute({
  method: 'post',
  path: '/cash-shifts/open',
  tags: sh,
  summary: 'Open a shift on a register with a counted float',
  description: 'One open shift per register and per cashier.',
  permissions: [P.CASH_SHIFTS_OPERATE],
  request: { body: openShiftSchema },
  response: shiftReportResponseSchema,
  status: 201,
});
documentRoute({
  method: 'get',
  path: '/cash-shifts/current',
  tags: sh,
  summary: 'My open shift (live X report), or null',
  permissions: [P.CASH_SHIFTS_OPERATE],
  response: shiftReportResponseSchema.nullable(),
});
documentRoute({
  method: 'get',
  path: '/cash-shifts',
  tags: sh,
  summary: 'Shift history (cashiers see their own)',
  permissions: [P.CASH_SHIFTS_OPERATE],
  request: { query: listShiftsQuerySchema },
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/cash-shifts/{id}',
  tags: sh,
  summary: 'Shift report (X while open, Z when closed)',
  permissions: [P.CASH_SHIFTS_OPERATE],
  request: { params: idParamSchema, query: shiftReportQuerySchema },
  response: shiftReportResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/cash-shifts/{id}/cash-movements',
  tags: sh,
  summary: 'Add cash to or withdraw cash from the drawer',
  description: 'Requires cash_shifts:manage, or supervisor credentials in `authorization`.',
  permissions: [P.CASH_SHIFTS_OPERATE],
  request: { params: idParamSchema, body: cashMovementSchema },
  response: shiftReportResponseSchema,
  status: 201,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/cash-shifts/{id}/close',
  tags: sh,
  summary: 'Close a shift with the counted cash',
  description:
    'Records expected cash, actual cash and the difference (positive = over, negative = short).',
  permissions: [P.CASH_SHIFTS_OPERATE],
  request: { params: idParamSchema, body: closeShiftSchema },
  response: shiftReportResponseSchema,
  extraErrors: [404],
});
