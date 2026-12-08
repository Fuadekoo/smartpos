/**
 * Payment terminals (tap-to-phone phones). Managing them is a settings task;
 * pairing and heartbeats come from the phone app, signed in as a seller.
 */
import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { deviceController } from '../controllers/device.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  createPairingCodeSchema,
  deviceResponseSchema,
  heartbeatResponseSchema,
  heartbeatSchema,
  pairDeviceSchema,
  pairingCodeResponseSchema,
  pairingStatusResponseSchema,
  updateDeviceSchema,
} from '../validators/device.validator.js';

const P = PERMISSIONS;
const byId = { params: idParamSchema };
const viewer = [authenticate(), requirePermission(P.SETTINGS_VIEW)] as const;
const manager = [authenticate(), requirePermission(P.SETTINGS_MANAGE)] as const;
const seller = [authenticate(), requirePermission(P.POS_SELL)] as const;

export const deviceRouter = Router();

// From the phone app.
deviceRouter.post(
  '/pair',
  ...seller,
  ...validated({ body: pairDeviceSchema }, deviceController.pair),
);
deviceRouter.post(
  '/heartbeat',
  ...seller,
  ...validated({ body: heartbeatSchema }, deviceController.heartbeat),
);

// Settings → Terminals.
deviceRouter.get('/', ...viewer, deviceController.list);
deviceRouter.post(
  '/pairing-codes',
  ...manager,
  ...validated({ body: createPairingCodeSchema }, deviceController.createPairingCode),
);
deviceRouter.get(
  '/pairing-codes/:id',
  ...manager,
  ...validated(byId, deviceController.pairingStatus),
);
deviceRouter.get('/:id', ...viewer, ...validated(byId, deviceController.get));
deviceRouter.patch(
  '/:id',
  ...manager,
  ...validated({ ...byId, body: updateDeviceSchema }, deviceController.update),
);
deviceRouter.delete('/:id', ...manager, ...validated(byId, deviceController.remove));

// --- OpenAPI --------------------------------------------------------------------
const tags = ['Terminals'];
documentRoute({
  method: 'get',
  path: '/devices',
  tags,
  summary: 'Payment terminals with their live status',
  description:
    '`connection` is online when the phone was heard from in the last minute (it sends a heartbeat every 20 seconds).',
  permissions: [P.SETTINGS_VIEW],
  response: z.array(deviceResponseSchema),
});
documentRoute({
  method: 'get',
  path: '/devices/{id}',
  tags,
  summary: 'One payment terminal',
  permissions: [P.SETTINGS_VIEW],
  request: { params: idParamSchema },
  response: deviceResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/devices/pairing-codes',
  tags,
  summary: 'Make a one-time code to connect a phone (valid 10 minutes)',
  description: 'The code is returned once; only its hash is stored. It can connect one phone.',
  permissions: [P.SETTINGS_MANAGE],
  request: { body: createPairingCodeSchema },
  response: pairingCodeResponseSchema,
  status: 201,
  extraErrors: [422],
});
documentRoute({
  method: 'get',
  path: '/devices/pairing-codes/{id}',
  tags,
  summary: 'Has the phone used the code yet? (poll while the code is shown)',
  permissions: [P.SETTINGS_MANAGE],
  request: { params: idParamSchema },
  response: pairingStatusResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/devices/pair',
  tags,
  summary: 'Phone app: connect this phone with a code from Settings → Terminals',
  description:
    'Pairing again with a new code reconnects the same phone (same device id) and turns it back on.',
  permissions: [P.POS_SELL],
  request: { body: pairDeviceSchema },
  response: deviceResponseSchema,
  status: 201,
  extraErrors: [422],
});
documentRoute({
  method: 'post',
  path: '/devices/heartbeat',
  tags,
  summary: 'Phone app: status report (every 20 seconds and on every change)',
  description:
    'Answers 403 `DEVICE_NOT_PAIRED` when the phone was disconnected, and 403 `DEVICE_DISABLED` when it was turned off.',
  permissions: [P.POS_SELL],
  request: { body: heartbeatSchema },
  response: heartbeatResponseSchema,
  extraErrors: [422],
});
documentRoute({
  method: 'patch',
  path: '/devices/{id}',
  tags,
  summary: 'Rename a terminal, move it to a branch, or turn it off / on',
  permissions: [P.SETTINGS_MANAGE],
  request: { params: idParamSchema, body: updateDeviceSchema },
  response: deviceResponseSchema,
  extraErrors: [404, 422],
});
documentRoute({
  method: 'delete',
  path: '/devices/{id}',
  tags,
  summary: 'Disconnect a terminal (it must be connected again with a new code)',
  permissions: [P.SETTINGS_MANAGE],
  request: { params: idParamSchema },
  status: 204,
  extraErrors: [404],
});
