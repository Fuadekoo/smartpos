/**
 * Settings → Payments: card gateway keys (test and production) and the
 * switch between them. Administrators only (settings:manage).
 */
import { Router } from 'express';
import { PERMISSIONS } from '../constants/permissions.js';
import { paymentSettingsController } from '../controllers/paymentSettings.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import {
  paymentSettingsResponseSchema,
  testPaymentSettingsResponseSchema,
  testPaymentSettingsSchema,
  updatePaymentSettingsSchema,
} from '../validators/paymentSettings.validator.js';

const P = PERMISSIONS;

export const paymentSettingsRouter = Router();
paymentSettingsRouter.use(authenticate(), requirePermission(P.SETTINGS_MANAGE));

paymentSettingsRouter.get('/', paymentSettingsController.get);
paymentSettingsRouter.put(
  '/',
  ...validated({ body: updatePaymentSettingsSchema }, paymentSettingsController.update),
);
paymentSettingsRouter.post(
  '/test',
  ...validated({ body: testPaymentSettingsSchema }, paymentSettingsController.test),
);

const tags = ['Payment settings'];
documentRoute({
  method: 'get',
  path: '/payment-settings',
  tags,
  summary: 'Card gateway settings (secret keys are never returned, only whether one is saved)',
  permissions: [P.SETTINGS_MANAGE],
  response: paymentSettingsResponseSchema,
});
documentRoute({
  method: 'put',
  path: '/payment-settings',
  tags,
  summary: 'Save the gateway keys and choose test mode or production',
  description:
    'Secret fields: leave out to keep the saved value, send an empty string to remove it. ' +
    'Secrets are encrypted with SETTINGS_ENCRYPTION_KEY. Checked like the .env file at boot; ' +
    'refused while a card payment is in progress. Switching to production needs `confirmProduction: true`.',
  permissions: [P.SETTINGS_MANAGE],
  request: { body: updatePaymentSettingsSchema },
  response: paymentSettingsResponseSchema,
  extraErrors: [409, 422],
});
documentRoute({
  method: 'post',
  path: '/payment-settings/test',
  tags,
  summary: 'Check that the keys work (opens a card form session; moves no money)',
  permissions: [P.SETTINGS_MANAGE],
  request: { body: testPaymentSettingsSchema },
  response: testPaymentSettingsResponseSchema,
  extraErrors: [422],
});
