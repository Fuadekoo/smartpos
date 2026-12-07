/**
 * Tap to phone (Android companion app). Auth is per route, not router-level:
 * the payments router below shares the /payments prefix with the sale
 * payments list (pos.routes.ts), which has its own middleware.
 */
import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { tapToPhoneController } from '../controllers/tapToPhone.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission, requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  cardPaymentResponseSchema,
  chargeDetailsSchema,
  claimTapPaymentSchema,
  deviceConfigQuerySchema,
  deviceConfigResponseSchema,
  payCardSchema,
  pendingTapPaymentSchema,
  pendingTapPaymentsQuerySchema,
  tapResultSchema,
} from '../validators/tapToPhone.validator.js';

const P = PERMISSIONS;
const byId = { params: idParamSchema };
const seller = [authenticate(), requirePermission(P.POS_SELL)] as const;

// --- /orders --------------------------------------------------------------------
export const orderRouter = Router();
orderRouter.post(
  '/:id/pay-card',
  ...seller,
  ...validated({ ...byId, body: payCardSchema }, tapToPhoneController.payCard),
);

// --- /payments (tap to phone) ----------------------------------------------------
export const tapPaymentRouter = Router();
tapPaymentRouter.get(
  '/device-config',
  ...seller,
  ...validated({ query: deviceConfigQuerySchema }, tapToPhoneController.deviceConfig),
);
tapPaymentRouter.get(
  '/pending',
  ...seller,
  ...validated({ query: pendingTapPaymentsQuerySchema }, tapToPhoneController.pending),
);
tapPaymentRouter.post(
  '/:id/claim',
  ...seller,
  ...validated({ ...byId, body: claimTapPaymentSchema }, tapToPhoneController.claim),
);
tapPaymentRouter.post(
  '/:id/result',
  ...seller,
  ...validated({ ...byId, body: tapResultSchema }, tapToPhoneController.result),
);
tapPaymentRouter.post('/:id/cancel', ...seller, ...validated(byId, tapToPhoneController.cancel));
tapPaymentRouter.get(
  '/:id',
  authenticate(),
  requireAnyPermission(P.POS_SELL, P.SALES_VIEW, P.SALES_VIEW_ALL),
  ...validated(byId, tapToPhoneController.getStatus),
);

// --- OpenAPI --------------------------------------------------------------------
const tags = ['Tap to phone'];
documentRoute({
  method: 'post',
  path: '/orders/{id}/pay-card',
  tags,
  summary: 'Ask the tap-to-phone app to charge a card for this open order (cart)',
  description:
    'Requires an `Idempotency-Key` header: repeating it returns the same payment (`Idempotent-Replayed: true`). ' +
    'Creates a PENDING payment; nothing is charged until a phone claims it and the cardholder taps. ' +
    'The amount is computed and checked on the server. Poll GET /payments/{paymentId} until `outcome` is not `processing`.',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema, body: payCardSchema },
  response: cardPaymentResponseSchema.extend({ paymentId: z.uuid() }),
  status: 201,
  extraErrors: [400, 404, 409, 422],
});
documentRoute({
  method: 'get',
  path: '/payments/device-config',
  tags,
  summary: 'Settings for the phone (mock or SDK mode, merchant id and secret key)',
  description:
    'In SDK mode this returns the Acceptance Devices secret key: the app keeps it in the Android Keystore. ' +
    'Never cached; each issue is written to the audit log with the device id.',
  permissions: [P.POS_SELL],
  request: { query: deviceConfigQuerySchema },
  response: deviceConfigResponseSchema,
  extraErrors: [422],
});
documentRoute({
  method: 'get',
  path: '/payments/pending',
  tags,
  summary: 'Payments waiting for a tap (for the phone to pick up)',
  description:
    'Unclaimed payments still inside the claim window, plus those this device already claimed (after an app restart).',
  permissions: [P.POS_SELL],
  request: { query: pendingTapPaymentsQuerySchema },
  response: z.array(pendingTapPaymentSchema),
  extraErrors: [422],
});
documentRoute({
  method: 'post',
  path: '/payments/{id}/claim',
  tags,
  summary: 'Take a payment for this phone before charging',
  description:
    'Only one device can claim a payment. Repeating the claim from the same device and user is allowed. ' +
    'Returns the amount and currency to charge.',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema, body: claimTapPaymentSchema },
  response: chargeDetailsSchema,
  extraErrors: [404, 409, 422],
});
documentRoute({
  method: 'post',
  path: '/payments/{id}/result',
  tags,
  summary: 'Report the result from the phone (APPROVED / DECLINED / CANCELLED / FAILED)',
  description:
    'Only from the device and user that claimed the payment. Idempotent: the same report again changes nothing. ' +
    'APPROVED completes the sale through the normal checkout. Never send card numbers: last four digits only.',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema, body: tapResultSchema },
  response: cardPaymentResponseSchema,
  extraErrors: [404, 409, 422],
});
documentRoute({
  method: 'get',
  path: '/payments/{id}',
  tags,
  summary: 'Tap to phone payment status (poll this)',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema },
  response: cardPaymentResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/payments/{id}/cancel',
  tags,
  summary: 'Withdraw a payment request no phone has taken yet (web POS)',
  description:
    'Only the cashier who asked for it, and only before a phone claims it: after that the phone may be charging.',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema },
  response: cardPaymentResponseSchema,
  extraErrors: [404, 409],
});
