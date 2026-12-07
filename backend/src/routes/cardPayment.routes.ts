import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { cardPaymentController } from '../controllers/cardPayment.controller.js';
import { tapToPhoneController } from '../controllers/tapToPhone.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission, requirePermission } from '../middleware/authorize.js';
import { validated } from '../middleware/validate.js';
import { idParamSchema } from '../validators/common.validator.js';
import {
  cardPaymentResponseSchema,
  createCardPaymentSchema,
  listCardPaymentsQuerySchema,
  reversalSchema,
} from '../validators/cardPayment.validator.js';
import { verifyCardPaymentSchema } from '../validators/tapToPhone.validator.js';

const P = PERMISSIONS;
const byId = { params: idParamSchema };
const canViewSales = requireAnyPermission(P.SALES_VIEW, P.SALES_VIEW_ALL);

export const cardPaymentRouter = Router();

// Webhook: no user session; authenticated by its signature. The raw body is
// kept for signature checking by app.ts (mounted before the JSON parser).
cardPaymentRouter.post('/webhooks/visa-acceptance', cardPaymentController.webhook);

cardPaymentRouter.use(authenticate());
cardPaymentRouter.get('/config', cardPaymentController.config);
cardPaymentRouter.post(
  '/capture-context',
  requirePermission(P.POS_SELL),
  cardPaymentController.captureContext,
);
cardPaymentRouter.post(
  '/',
  requirePermission(P.POS_SELL),
  ...validated({ body: createCardPaymentSchema }, cardPaymentController.create),
);
cardPaymentRouter.get(
  '/',
  canViewSales,
  ...validated({ query: listCardPaymentsQuerySchema }, cardPaymentController.list),
);
cardPaymentRouter.get(
  '/:id',
  requireAnyPermission(P.POS_SELL, P.SALES_VIEW, P.SALES_VIEW_ALL),
  ...validated(byId, cardPaymentController.getById),
);
cardPaymentRouter.post(
  '/:id/void',
  requirePermission(P.SALES_CANCEL),
  ...validated({ ...byId, body: reversalSchema }, cardPaymentController.void),
);
cardPaymentRouter.post(
  '/:id/refund',
  requirePermission(P.SALES_RETURN),
  ...validated({ ...byId, body: reversalSchema }, cardPaymentController.refund),
);

// Tap to phone results come from the phone: a supervisor checks them off.
cardPaymentRouter.post(
  '/:id/verify',
  requirePermission(P.SALES_CANCEL),
  ...validated({ ...byId, body: verifyCardPaymentSchema }, tapToPhoneController.verify),
);

// --- OpenAPI --------------------------------------------------------------------
const tags = ['Card payments'];
documentRoute({
  method: 'post',
  path: '/card-payments/webhooks/visa-acceptance',
  tags,
  summary: 'Gateway webhook (Visa Acceptance / Cybersource)',
  description:
    'Verified with the `v-c-signature` header (HMAC-SHA256 of `timestamp.body`, shared secret VA_WEBHOOK_SECRET). ' +
    'Processed once per event and transaction; the payment status is always re-read from the gateway.',
  auth: false,
  extraErrors: [400, 404],
});
documentRoute({
  method: 'get',
  path: '/card-payments/config',
  tags,
  summary: 'Card payment settings for the UI (provider, sandbox/production)',
  response: z.object({
    enabled: z.boolean(),
    provider: z.string().nullable(),
    environment: z.enum(['sandbox', 'production']),
    testMode: z.boolean(),
    currency: z.string().nullable(),
    tapToPhone: z.object({ enabled: z.boolean(), mode: z.enum(['mock', 'sdk']).nullable() }),
  }),
});
documentRoute({
  method: 'post',
  path: '/card-payments/capture-context',
  tags,
  summary: 'Start a hosted card-entry session (Microform capture context)',
  description:
    'The card number and CVV are typed into the gateway’s fields; this API never receives them.',
  permissions: [P.POS_SELL],
});
documentRoute({
  method: 'post',
  path: '/card-payments',
  tags,
  summary: 'Charge a card for an open cart',
  description:
    'Requires an `Idempotency-Key` header: repeating it returns the same payment (`Idempotent-Replayed: true`). ' +
    'Returns at once with status PENDING; poll GET /card-payments/{id} until `outcome` is not `processing`. ' +
    'On approval the sale is completed with a CARD tender.',
  permissions: [P.POS_SELL],
  request: { body: createCardPaymentSchema },
  response: cardPaymentResponseSchema,
  status: 201,
  extraErrors: [400, 409, 422],
});
documentRoute({
  method: 'get',
  path: '/card-payments',
  tags,
  summary: 'Card payments',
  permissions: [P.SALES_VIEW],
  request: { query: listCardPaymentsQuerySchema },
  paginated: true,
});
documentRoute({
  method: 'get',
  path: '/card-payments/{id}',
  tags,
  summary: 'Card payment status (poll this) with its audit trail',
  permissions: [P.POS_SELL],
  request: { params: idParamSchema },
  response: cardPaymentResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/card-payments/{id}/void',
  tags,
  summary: 'Void a card charge whose sale is not active',
  description:
    'For approvals whose sale never completed or was cancelled. Cancelling a completed sale voids its card payment automatically.',
  permissions: [P.SALES_CANCEL],
  request: { params: idParamSchema, body: reversalSchema },
  response: cardPaymentResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/card-payments/{id}/refund',
  tags,
  summary: 'Refund what the books owe on this card',
  description:
    'Sends back the card share of cancellations and returns not yet refunded at the gateway (e.g. retry after a failure).',
  permissions: [P.SALES_RETURN],
  request: { params: idParamSchema, body: reversalSchema },
  response: cardPaymentResponseSchema,
  extraErrors: [404],
});
documentRoute({
  method: 'post',
  path: '/card-payments/{id}/verify',
  tags,
  summary: 'Mark a tap to phone payment as checked against the Business Center',
  description:
    'Daily check of results reported by phones. If money was given back in the Business Center, send refundedAmount: ' +
    'the payment becomes (partially) refunded. Recorded in the payment trail and the audit log.',
  permissions: [P.SALES_CANCEL],
  request: { params: idParamSchema, body: verifyCardPaymentSchema },
  response: cardPaymentResponseSchema,
  extraErrors: [404, 409, 422],
});
