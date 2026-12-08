/**
 * Card payments through the payment gateway.
 *
 * Flow ("Pay by card" at the POS):
 *   1. The browser gets a capture context and shows the gateway's hosted card
 *      fields; the card becomes a one-time token. No card data reaches us.
 *   2. POST /card-payments: the cart (the order) is locked and re-priced, the
 *      tenders are checked against its total, and a PENDING CardPayment is
 *      saved with the client's Idempotency-Key (duplicate submissions return
 *      the same payment). The call returns 202 at once.
 *   3. In the background the card is authorized and captured (one attempt,
 *      never retried). APPROVED → the existing checkout completes the sale with
 *      a CARD tender linked to this payment, exactly like any other sale.
 *      If the sale cannot complete, the charge is voided.
 *   4. The browser polls GET /card-payments/:id until `outcome` is final.
 *
 * Safety nets: webhooks and a reconciliation job resolve payments whose
 * outcome was unknown (timeouts) and reverse card money whose sale never
 * completed, was cancelled or returned.
 */
import { randomUUID } from 'node:crypto';
import type { TxClient } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { PERMISSIONS } from '../constants/permissions.js';
import type { CardPaymentStatus, Prisma } from '../generated/prisma/client.js';
import {
  cardPaymentRepository,
  type CardPaymentRecord,
  type EventInput,
} from '../repositories/cardPayment.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope } from '../utils/branchAccess.js';
import { formatMoney, minDecimal, toDecimal, ZERO } from '../utils/decimal.js';
import { onShutdown } from '../utils/lifecycle.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateCardPaymentInput,
  ListCardPaymentsQuery,
} from '../validators/cardPayment.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import {
  gatewayEnvironment,
  getPaymentProvider,
  settingsCurrency,
  webhookSecret,
  paymentEnvironment,
  TAP_TO_PHONE_PROVIDER,
  tapToPhoneEnabled,
  tapToPhoneMode,
} from './payments/providerFactory.js';
import { paymentConfig } from './payments/paymentConfig.js';
import {
  assertTransition,
  canTransition,
  checkoutOutcome,
  holdsFunds,
} from './payments/statusMachine.js';
import type { PaymentProvider, ProviderResult, StatusResult } from './payments/types.js';
import { SIGNATURE_HEADER, verifyWebhookSignature } from './payments/webhookSignature.js';
import { posService, SALE_TX } from './pos.service.js';
import { allocatePayments } from './saleCalculator.service.js';
import { settingsService } from './settings.service.js';

type Source = EventInput['source'];

// -----------------------------------------------------------------------------
// DTO
// -----------------------------------------------------------------------------

function person(u: { id: string; firstName: string; lastName: string }) {
  return { id: u.id, name: `${u.firstName} ${u.lastName}`.trim() };
}

export function toCardPaymentDto(p: CardPaymentRecord) {
  return {
    id: p.id,
    saleId: p.saleId,
    invoiceNumber: p.sale.invoiceNumber,
    saleStatus: p.sale.status,
    amount: formatMoney(p.amount),
    refundedAmount: formatMoney(p.refundedAmount),
    currency: p.currency,
    status: p.status,
    outcome: checkoutOutcome({
      status: p.status,
      errorCode: p.errorCode,
      saleStatus: p.sale.status,
    }),
    provider: p.provider,
    environment: p.environment,
    providerTxnId: p.providerTxnId,
    authCode: p.authCode,
    maskedPan: p.maskedPan ? `•••• ${p.maskedPan}` : null,
    last4: p.maskedPan,
    cardBrand: p.cardBrand,
    errorCode: p.errorCode,
    errorMessage: p.errorMessage,
    initiatedBy: person(p.initiatedBy),
    /** Tap to phone: the phone (and its signed-in user) charging this payment. */
    claimedBy: p.claimedBy ? person(p.claimedBy) : null,
    claimedDeviceId: p.claimedDeviceId,
    claimedAt: p.claimedAt,
    /** Tap to phone: a supervisor checked it against the gateway's reports. */
    verifiedBy: p.verifiedBy ? person(p.verifiedBy) : null,
    verifiedAt: p.verifiedAt,
    approvedAt: p.approvedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export type CardPaymentDto = ReturnType<typeof toCardPaymentDto>;

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function requireProvider(): PaymentProvider {
  const provider = getPaymentProvider();
  if (!provider) {
    throw AppError.unprocessable('CARD_PAYMENTS_DISABLED', 'Card payments are not enabled');
  }
  return provider;
}

/**
 * Whether a web card payment belongs to the gateway in use now. A payment made
 * in test mode must never be voided or refunded with production keys (or the
 * reverse), nor a mock payment sent to Visa.
 */
function onCurrentGateway(payment: CardPaymentRecord, provider = getPaymentProvider()): boolean {
  return (
    !!provider && payment.provider === provider.name && payment.environment === paymentEnvironment()
  );
}

const environmentLabel = (e: string) => (e === 'SANDBOX' ? 'test mode (sandbox)' : 'production');

/** Tap to phone money moves on the phone or in the Business Center, never from here. */
function assertNotTap(payment: CardPaymentRecord) {
  if (payment.provider === TAP_TO_PHONE_PROVIDER) {
    throw AppError.unprocessable(
      'TAP_TO_PHONE_REVERSAL',
      'Void or refund tap to phone payments in the Business Center, then record it with "Mark as checked"',
    );
  }
}

async function load(id: string): Promise<CardPaymentRecord> {
  const payment = await cardPaymentRepository.findById(id);
  if (!payment) throw AppError.notFound('Card payment');
  return payment;
}

function assertCanSee(payment: CardPaymentRecord, actor: AuthUser) {
  assertBranchAccess(actor, payment.sale.branchId);
  const seesAll = actor.isAdmin || actor.permissions.has(PERMISSIONS.SALES_VIEW_ALL);
  if (!seesAll && payment.initiatedById !== actor.id) throw AppError.notFound('Card payment');
}

function truncate(value: string | null | undefined, max: number): string | null {
  return value ? value.slice(0, max) : null;
}

/** Only the four last digits are ever stored. */
function safeLast4(value: string | null | undefined): string | null {
  return value && /^\d{4}$/.test(value) ? value : null;
}

/** Charge currency: the payment settings' currency, else the store's currency setting. */
async function chargeCurrency(branchId: string | null, db?: TxClient): Promise<string> {
  const fixed = settingsCurrency();
  if (fixed) return fixed;
  const currency = await settingsService.get('currency', branchId, db);
  return currency.code;
}

/**
 * Compare-and-set status change plus its audit event, in one transaction.
 * Returns false when the payment had already moved on (a webhook or the
 * reconciliation job got there first): callers then simply reload it.
 */
async function transition(
  payment: { id: string; status: CardPaymentStatus },
  to: CardPaymentStatus,
  data: Prisma.CardPaymentUncheckedUpdateManyInput,
  event: { source: Source; message?: string | null; payload?: Prisma.InputJsonValue | null },
): Promise<boolean> {
  assertTransition(payment.status, to);
  return withTransaction(async (tx) => {
    const changed = await cardPaymentRepository.updateIfStatus(
      payment.id,
      payment.status,
      { ...data, status: to },
      tx,
    );
    if (!changed) return false;
    await cardPaymentRepository.addEvent(
      {
        cardPaymentId: payment.id,
        type: 'STATUS_CHANGED',
        source: event.source,
        fromStatus: payment.status,
        toStatus: to,
        message: event.message ?? null,
        payload: event.payload ?? null,
      },
      tx,
    );
    return true;
  });
}

async function recordEvent(event: EventInput) {
  try {
    await cardPaymentRepository.addEvent(event);
  } catch (error) {
    logger.error('Failed to record card payment event', { type: event.type, error });
  }
}

/** Gateway result fields worth keeping in the audit trail (never tokens or secrets). */
function resultPayload(result: ProviderResult | StatusResult): Prisma.InputJsonValue {
  const r = result as Partial<ProviderResult & StatusResult>;
  return {
    outcome: r.outcome ?? null,
    state: r.state ?? null,
    providerStatus: r.providerStatus ?? null,
    providerTxnId: r.providerTxnId ?? null,
    errorCode: r.errorCode ?? null,
  };
}

// -----------------------------------------------------------------------------
// Background work (authorization, completion) — tracked for tests and shutdown
// -----------------------------------------------------------------------------

const inFlight = new Set<Promise<unknown>>();

function runInBackground(label: string, work: () => Promise<unknown>) {
  const promise = work()
    .catch((error) => logger.error(`Card payment ${label} failed`, { error }))
    .finally(() => inFlight.delete(promise));
  inFlight.add(promise);
}

/** Waits for background card work (tests, graceful shutdown). */
export async function drainCardPaymentWork(): Promise<void> {
  while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
}

onShutdown(drainCardPaymentWork);

interface StoredTender {
  method: string;
  amount: string;
  reference?: string;
  provider?: string;
}

/** APPROVED → complete the sale through the normal checkout; on failure void the charge. */
async function completeSale(paymentId: string, actor: AuthUser, ctx: RequestContext) {
  const payment = await load(paymentId);
  if (payment.status !== 'APPROVED' || payment.sale.status !== 'HELD') return;
  const others = (payment.otherTenders as StoredTender[] | null) ?? [];
  try {
    await posService.checkoutCart(
      payment.saleId,
      {
        payments: [
          ...others.map((t) => ({
            method: t.method as never,
            amount: t.amount,
            ...(t.reference ? { reference: t.reference } : {}),
            ...(t.provider ? { provider: t.provider } : {}),
          })),
          {
            method: 'CARD',
            amount: payment.amount.toFixed(2),
            ...(payment.providerTxnId ? { reference: payment.providerTxnId } : {}),
            provider: payment.provider,
            cardPaymentId: payment.id,
          },
        ],
        ...(payment.note ? { note: payment.note } : {}),
      },
      `card-payment:${payment.id}`,
      actor,
      ctx,
    );
  } catch (error) {
    const message = error instanceof AppError ? error.message : 'The sale could not be completed';
    const code = error instanceof AppError ? error.code : 'SALE_COMPLETION_FAILED';
    await recordEvent({
      cardPaymentId: payment.id,
      type: 'SALE_COMPLETION_FAILED',
      source: 'SYSTEM',
      message,
      payload: { code },
    });
    if (!(error instanceof AppError)) logger.error('Card sale completion failed', { error });
    // The customer must not pay for a sale that did not happen.
    await reverse(payment.id, 'SYSTEM', { errorCode: code, errorMessage: message });
  }
}

async function authorize(
  paymentId: string,
  token: string,
  cardholder: CreateCardPaymentInput['cardholder'],
  actor: AuthUser,
  ctx: RequestContext,
) {
  const provider = requireProvider();
  const payment = await load(paymentId);
  if (payment.status !== 'PENDING') return;

  let result: ProviderResult;
  try {
    result = await provider.createPayment({
      reference: payment.id,
      amount: payment.amount.toFixed(2),
      currency: payment.currency,
      token,
      capture: true,
      cardholder: cardholder ?? null,
    });
  } catch (error) {
    logger.error('Card authorization threw', { paymentId, error });
    result = { outcome: 'UNKNOWN', errorCode: 'UNEXPECTED_ERROR', message: 'Unexpected error' };
  }

  const card = {
    maskedPan: safeLast4(result.last4),
    cardBrand: truncate(result.cardBrand, 20),
  };
  const payload = resultPayload(result);
  switch (result.outcome) {
    case 'APPROVED':
      await transition(
        payment,
        'APPROVED',
        {
          ...card,
          providerTxnId: truncate(result.providerTxnId, 64),
          authCode: truncate(result.authCode, 16),
          approvedAt: new Date(),
          errorCode: null,
          errorMessage: null,
        },
        { source: 'PROVIDER', message: 'Authorized and captured', payload },
      );
      await completeSale(payment.id, actor, ctx);
      return;
    case 'DECLINED':
    case 'ERROR':
      await transition(
        payment,
        result.outcome === 'DECLINED' ? 'DECLINED' : 'FAILED',
        {
          ...card,
          providerTxnId: truncate(result.providerTxnId, 64),
          errorCode: truncate(result.errorCode, 64),
          errorMessage: truncate(result.message, 255),
        },
        { source: 'PROVIDER', message: result.message ?? null, payload },
      );
      return;
    case 'UNKNOWN':
      // Do NOT retry: the charge may have gone through. Stay PENDING until a
      // status check (webhook / reconciliation) tells us what happened.
      await cardPaymentRepository.update(payment.id, {
        ...card,
        errorCode: truncate(result.errorCode, 64),
        errorMessage: 'No answer from the card gateway yet. Do not charge the card again.',
      });
      await recordEvent({
        cardPaymentId: payment.id,
        type: 'PROVIDER_ERROR',
        source: 'PROVIDER',
        message: result.message ?? 'Outcome unknown',
        payload,
      });
      return;
  }
}

// -----------------------------------------------------------------------------
// Reversals (void / refund)
// -----------------------------------------------------------------------------

/** How much of this payment the books say must go back to the customer. */
async function refundTarget(payment: CardPaymentRecord) {
  if (payment.sale.status === 'HELD') return payment.amount; // sale never completed
  const refunded = await cardPaymentRepository.cardRefundsOnSale(payment.saleId);
  return minDecimal(payment.amount, refunded ?? ZERO);
}

/**
 * Gives card money back to match the books: voids the whole charge when
 * possible (same day, before settlement), otherwise refunds what is owed.
 * Safe to call repeatedly: it only acts on the outstanding difference.
 */
async function reverse(
  paymentId: string,
  source: Source,
  failure?: { errorCode: string; errorMessage: string },
): Promise<CardPaymentRecord> {
  const payment = await load(paymentId);
  if (!holdsFunds(payment.status)) return payment;

  const target = await refundTarget(payment);
  const outstanding = target.minus(payment.refundedAmount);
  if (outstanding.lessThanOrEqualTo(0)) return payment;
  if (payment.provider === TAP_TO_PHONE_PROVIDER) {
    return flagTapReversal(payment, outstanding.toFixed(2), source, failure);
  }
  const provider = requireProvider();
  if (!onCurrentGateway(payment, provider)) {
    // Settings changed since (Settings → Payments): a person refunds it.
    return flagTapReversal(payment, outstanding.toFixed(2), source, {
      errorCode: failure?.errorCode ?? 'GATEWAY_CHANGED',
      errorMessage: `Paid in ${environmentLabel(payment.environment)} with ${payment.provider}; the gateway settings have changed since`,
    });
  }

  const request = {
    reference: payment.id,
    providerTxnId: payment.providerTxnId ?? '',
    amount: outstanding.toFixed(2),
    currency: payment.currency,
  };
  const fullAmount = outstanding.equals(payment.amount);

  if (fullAmount && payment.status === 'APPROVED') {
    const voided = await provider.void(request);
    if (voided.outcome === 'APPROVED') {
      await transition(payment, 'VOIDED', failure ?? { errorCode: null, errorMessage: null }, {
        source,
        message: 'Voided at the gateway',
        payload: resultPayload(voided),
      });
      return load(paymentId);
    }
    await recordEvent({
      cardPaymentId: payment.id,
      type: 'PROVIDER_ERROR',
      source,
      message: `Void not accepted (${voided.errorCode ?? voided.outcome}); trying a refund`,
      payload: resultPayload(voided),
    });
    if (voided.outcome === 'UNKNOWN') {
      // The void may have worked: a refund now could pay the customer twice.
      await cardPaymentRepository.update(payment.id, {
        errorCode: 'REVERSAL_PENDING',
        errorMessage: 'Void sent; waiting for the gateway to confirm',
      });
      return load(paymentId);
    }
  }

  if (!payment.providerTxnId) {
    await cardPaymentRepository.update(payment.id, {
      errorCode: 'REVERSAL_FAILED',
      errorMessage: 'The charge could not be voided; refund it from the gateway portal',
    });
    return load(paymentId);
  }

  const refunded = await provider.refund(request);
  if (refunded.outcome === 'APPROVED') {
    const total = payment.refundedAmount.plus(outstanding);
    const to: CardPaymentStatus = total.greaterThanOrEqualTo(payment.amount)
      ? 'REFUNDED'
      : 'PARTIALLY_REFUNDED';
    await transition(
      payment,
      to,
      {
        refundedAmount: total,
        ...(failure ?? { errorCode: null, errorMessage: null }),
      },
      {
        source,
        message: `Refunded ${outstanding.toFixed(2)} ${payment.currency}`,
        payload: resultPayload(refunded),
      },
    );
  } else {
    await cardPaymentRepository.update(payment.id, {
      errorCode: refunded.outcome === 'UNKNOWN' ? 'REVERSAL_PENDING' : 'REVERSAL_FAILED',
      errorMessage: truncate(
        refunded.message ?? 'The gateway did not accept the refund; it will be retried',
        255,
      ),
    });
    await recordEvent({
      cardPaymentId: payment.id,
      type: 'PROVIDER_ERROR',
      source,
      message: refunded.message ?? 'Refund not accepted',
      payload: resultPayload(refunded),
    });
  }
  return load(paymentId);
}

/**
 * Tap to phone money is never moved back automatically: this server has no
 * documented way to void or refund a device transaction. It is flagged
 * (CHECK_GATEWAY) for a supervisor, who refunds it in the Business Center and
 * records that with "Mark as checked". Flagged payments are skipped by the
 * reconciliation job, so the flag is raised once.
 */
async function flagTapReversal(
  payment: CardPaymentRecord,
  amount: string,
  source: Source,
  failure?: { errorCode: string; errorMessage: string },
): Promise<CardPaymentRecord> {
  if (payment.errorCode === 'CHECK_GATEWAY') return payment;
  const why = failure?.errorMessage ? `${failure.errorMessage}. ` : '';
  const message = `${why}Refund ${amount} ${payment.currency} in the Business Center, then mark it as checked`;
  await cardPaymentRepository.update(payment.id, {
    errorCode: 'CHECK_GATEWAY',
    errorMessage: truncate(message, 255),
  });
  await recordEvent({
    cardPaymentId: payment.id,
    type: 'REFUND',
    source,
    message: `Refund needed (not automatic): ${message}`,
    payload: { amount, reason: failure?.errorCode ?? null },
  });
  return load(payment.id);
}

/**
 * Tap to phone payments no phone reported on in time. Unclaimed: nothing was
 * charged, so it simply expires. Claimed: the phone may have charged the card
 * and lost its connection, so it fails as CHECK_GATEWAY; a late result from
 * that phone still counts (FAILED → APPROVED).
 */
async function expireTapPayment(payment: CardPaymentRecord, now: Date): Promise<boolean> {
  if (payment.provider !== TAP_TO_PHONE_PROVIDER || payment.status !== 'PENDING') return false;
  const claimDeadline = payment.createdAt.getTime() + env.TAP_TO_PHONE_CLAIM_MINUTES * 60_000;
  const resultDeadline = payment.claimedAt
    ? payment.claimedAt.getTime() + env.TAP_TO_PHONE_RESULT_MINUTES * 60_000
    : null;
  if (resultDeadline === null) {
    if (now.getTime() <= claimDeadline) return false;
    return transition(
      payment,
      'FAILED',
      {
        errorCode: 'EXPIRED',
        errorMessage: 'No phone picked up this payment in time. Nothing was charged.',
      },
      { source: 'RECONCILIATION', message: 'Not claimed by a phone in time' },
    );
  }
  if (now.getTime() <= resultDeadline) return false;
  return transition(
    payment,
    'FAILED',
    {
      errorCode: 'CHECK_GATEWAY',
      errorMessage:
        'The phone never reported a result. Check the Business Center before charging the card again.',
    },
    { source: 'RECONCILIATION', message: 'No result from the phone in time' },
  );
}

/** Applies what the gateway reports (webhook / reconciliation) to our record. */
async function applyGatewayState(payment: CardPaymentRecord, status: StatusResult, source: Source) {
  const payload = resultPayload(status);
  const details = {
    ...(status.providerTxnId && !payment.providerTxnId
      ? { providerTxnId: truncate(status.providerTxnId, 64) }
      : {}),
    ...(status.authCode && !payment.authCode ? { authCode: truncate(status.authCode, 16) } : {}),
    ...(safeLast4(status.last4) && !payment.maskedPan
      ? { maskedPan: safeLast4(status.last4) }
      : {}),
  };
  switch (status.state) {
    case 'APPROVED':
      if (canTransition(payment.status, 'APPROVED')) {
        await transition(
          payment,
          'APPROVED',
          { ...details, approvedAt: new Date(), errorCode: null, errorMessage: null },
          { source, message: 'Approval confirmed by the gateway', payload },
        );
      }
      // A webhook can arrive while the checkout is still completing the sale,
      // so only the reconciliation job (which sees stale payments only) gives
      // back late approvals whose sale never completed.
      if (source === 'RECONCILIATION' && payment.sale.status === 'HELD') {
        await reverse(payment.id, source, {
          errorCode: 'LATE_APPROVAL',
          errorMessage: 'Approved after the checkout gave up; the charge was reversed',
        });
      }
      return;
    case 'DECLINED':
      if (canTransition(payment.status, 'DECLINED')) {
        await transition(
          payment,
          'DECLINED',
          { ...details, errorCode: 'DECLINED', errorMessage: 'Declined' },
          { source, message: 'Decline confirmed by the gateway', payload },
        );
      }
      return;
    case 'VOIDED':
      if (canTransition(payment.status, 'VOIDED')) {
        await transition(payment, 'VOIDED', details, {
          source,
          message: 'Void confirmed by the gateway',
          payload,
        });
      }
      return;
    case 'NOT_FOUND': {
      // The gateway never saw it. Give search indexing time before giving up,
      // then send a timeout void in case the request did arrive.
      const giveUpAt = payment.createdAt.getTime() + 3 * env.PAYMENT_PENDING_MINUTES * 60_000;
      if (payment.status === 'PENDING' && Date.now() > giveUpAt) {
        const provider = requireProvider();
        const voided = await provider
          .void({
            reference: payment.id,
            providerTxnId: '',
            amount: payment.amount.toFixed(2),
            currency: payment.currency,
          })
          .catch(() => null);
        await transition(
          payment,
          'FAILED',
          { errorCode: 'NOT_FOUND_AT_GATEWAY', errorMessage: 'The gateway has no record of it' },
          {
            source,
            message: 'Not found at the gateway; timeout void sent',
            payload: { ...((voided && resultPayload(voided)) as object), state: 'NOT_FOUND' },
          },
        );
      }
      return;
    }
    case 'REFUNDED':
      // Money went back outside our records (e.g. the gateway portal): stop
      // automatic retries and flag it for a person to check.
      if (holdsFunds(payment.status)) {
        await cardPaymentRepository.update(payment.id, {
          errorCode: 'CHECK_GATEWAY',
          errorMessage: 'The gateway reports a refund not recorded here; check the gateway portal',
        });
      }
      await recordEvent({
        cardPaymentId: payment.id,
        type: 'RECONCILIATION',
        source,
        message: 'Gateway reports REFUNDED',
        payload,
      });
      return;
    case 'PENDING':
      await recordEvent({
        cardPaymentId: payment.id,
        type: 'RECONCILIATION',
        source,
        message: `Gateway reports ${status.state}`,
        payload,
      });
      return;
  }
}

// -----------------------------------------------------------------------------
// Service
// -----------------------------------------------------------------------------

export const cardPaymentService = {
  /** Public, non-secret settings for the UI (banner, card form). */
  async config(actor: AuthUser) {
    const provider = getPaymentProvider();
    const tapMode = tapToPhoneMode();
    const tap = tapMode !== 'disabled';
    const branchId = actor.defaultBranchId ?? actor.branchIds[0] ?? null;
    const environment = gatewayEnvironment();
    const sandbox = environment === 'sandbox';
    return {
      enabled: provider !== null,
      provider: provider?.name ?? null,
      environment,
      testMode: (provider !== null && sandbox) || (tap && (sandbox || tapMode === 'mock')),
      currency: provider || tap ? await chargeCurrency(branchId) : null,
      /** Tap to phone: an Android phone charges the card (mock = simulated taps). */
      tapToPhone: { enabled: tap, mode: tap ? tapMode : null },
    };
  },

  async captureContext() {
    const provider = requireProvider();
    try {
      return await provider.createCaptureContext();
    } catch (error) {
      logger.error('Could not create a card capture context', { error });
      throw AppError.serviceUnavailable('The card gateway is not reachable. Try again.');
    }
  },

  async create(
    input: CreateCardPaymentInput,
    idempotencyKey: string,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<{ payment: CardPaymentDto; replayed: boolean }> {
    const provider = requireProvider();

    const replay = async () => {
      const existing = await cardPaymentRepository.findByIdempotencyKey(idempotencyKey);
      if (!existing) return null;
      if (existing.initiatedById !== actor.id || existing.saleId !== input.saleId) {
        throw AppError.conflict(
          'This Idempotency-Key has already been used for a different request',
        );
      }
      return { payment: toCardPaymentDto(existing), replayed: true };
    };
    const replayed = await replay();
    if (replayed) return replayed;

    if (input.otherTenders.some((t) => t.method === 'CARD')) {
      throw AppError.unprocessable(
        'ONE_CARD_PAYMENT',
        'Only one card payment per sale; pay the rest with another method',
      );
    }

    const id = randomUUID();
    try {
      await withTransaction(async (tx) => {
        const cart = await posService.lockAndPriceCart(tx, input.saleId, actor);
        if (cart.cashierId !== actor.id) {
          throw AppError.forbidden('Only the cashier who owns this cart can take its payment');
        }
        if (cart.itemCount === 0) {
          throw AppError.unprocessable('EMPTY_CART', 'Add at least one item before checkout');
        }
        const active = await cardPaymentRepository.findActiveForSale(input.saleId, tx);
        if (active.length > 0) {
          throw new AppError(
            409,
            'CARD_PAYMENT_IN_PROGRESS',
            'A card payment for this sale is already in progress',
            { cardPaymentId: active[0]!.id },
          );
        }
        // Validates the split now, so the card is not charged for a sale that
        // cannot complete (amount above total, missing reference, …).
        allocatePayments(cart.grandTotal, [
          ...input.otherTenders,
          { method: 'CARD', amount: input.amount },
        ]);
        const currency = await chargeCurrency(cart.branchId, tx);

        await cardPaymentRepository.create(
          {
            id,
            saleId: input.saleId,
            amount: toDecimal(input.amount),
            currency,
            provider: provider.name,
            environment: paymentEnvironment(),
            idempotencyKey,
            otherTenders: input.otherTenders as unknown as Prisma.InputJsonValue,
            note: input.note ?? null,
            initiatedById: actor.id,
          },
          tx,
        );
        await cardPaymentRepository.addEvent(
          {
            cardPaymentId: id,
            type: 'CREATED',
            source: 'API',
            toStatus: 'PENDING',
            message: `Card payment of ${input.amount} ${currency} started`,
          },
          tx,
        );
      }, SALE_TX);
    } catch (error) {
      // Two identical submissions raced: the loser returns the winner's payment.
      if (
        error instanceof Error &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002'
      ) {
        const winner = await replay();
        if (winner) return winner;
      }
      throw error;
    }

    // The token is used once, in memory, and never stored.
    runInBackground('authorization', () =>
      authorize(id, input.token, input.cardholder, actor, ctx),
    );
    return { payment: toCardPaymentDto(await load(id)), replayed: false };
  },

  async getById(id: string, actor: AuthUser) {
    let payment = await load(id);
    assertCanSee(payment, actor);
    // A polling screen should not wait for the reconciliation job.
    if (await expireTapPayment(payment, new Date())) payment = await load(id);
    const events = await cardPaymentRepository.listEvents(id);
    return { ...toCardPaymentDto(payment), events };
  },

  async list(query: ListCardPaymentsQuery, actor: AuthUser) {
    const where: Prisma.CardPaymentWhereInput = {};
    const scope = branchScope(actor, query.branchId);
    if (scope) where.sale = { branchId: scope };
    if (!actor.isAdmin && !actor.permissions.has(PERMISSIONS.SALES_VIEW_ALL)) {
      where.initiatedById = actor.id;
    }
    if (query.status) where.status = query.status;
    if (query.saleId) where.saleId = query.saleId;
    if (query.provider) where.provider = query.provider;
    if (query.verified !== undefined) where.verifiedAt = query.verified ? { not: null } : null;
    if (query.search) {
      where.OR = [
        { providerTxnId: { contains: query.search, mode: 'insensitive' } },
        { maskedPan: query.search },
        { sale: { invoiceNumber: { contains: query.search, mode: 'insensitive' } } },
      ];
    }
    const { items, total } = await cardPaymentRepository.list({ where, ...toSkipTake(query) });
    return { items: items.map(toCardPaymentDto), pagination: buildPaginationMeta(query, total) };
  },

  /**
   * Manual void (supervisor): only for card money whose sale is not, or no
   * longer, active. Cancelling a completed sale voids its card automatically.
   */
  async void(id: string, reason: string, actor: AuthUser, ctx: RequestContext) {
    const payment = await load(id);
    assertBranchAccess(actor, payment.sale.branchId);
    assertNotTap(payment);
    if (payment.status !== 'APPROVED') {
      throw AppError.unprocessable('NOT_VOIDABLE', 'Only an approved card payment can be voided');
    }
    if (payment.sale.status === 'COMPLETED') {
      throw AppError.unprocessable(
        'CANCEL_SALE_FIRST',
        'This card paid a completed sale: cancel the sale instead (its card payment is voided automatically)',
      );
    }
    const result = await reverse(id, 'API');
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CARD_PAYMENT_VOIDED,
      entityType: 'CardPayment',
      entityId: id,
      branchId: payment.sale.branchId,
      metadata: { reason, status: result.status, amount: formatMoney(payment.amount) },
    });
    return toCardPaymentDto(result);
  },

  /**
   * Manual refund (supervisor): sends back what the books owe the customer on
   * this card (from a cancellation or returns) that has not reached them yet.
   */
  async refund(id: string, reason: string, actor: AuthUser, ctx: RequestContext) {
    const payment = await load(id);
    assertBranchAccess(actor, payment.sale.branchId);
    assertNotTap(payment);
    if (!holdsFunds(payment.status)) {
      throw AppError.unprocessable('NOT_REFUNDABLE', 'This card payment holds no money to refund');
    }
    const outstanding = (await refundTarget(payment)).minus(payment.refundedAmount);
    if (outstanding.lessThanOrEqualTo(0)) {
      throw AppError.unprocessable(
        'RETURN_ITEMS_FIRST',
        'Nothing is owed on this card: process a return (refund method Card) or cancel the sale first',
      );
    }
    const result = await reverse(id, 'API');
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CARD_PAYMENT_REFUNDED,
      entityType: 'CardPayment',
      entityId: id,
      branchId: payment.sale.branchId,
      metadata: { reason, status: result.status, amount: outstanding.toFixed(2) },
    });
    return toCardPaymentDto(result);
  },

  /**
   * After a sale is cancelled or returned: give card money back at the gateway.
   * Never throws (the sale change is already committed); failures are recorded
   * and retried by the reconciliation job.
   */
  async syncSaleReversals(saleId: string): Promise<void> {
    try {
      const payments = await cardPaymentRepository.findActiveForSale(saleId);
      for (const payment of payments) {
        if (!holdsFunds(payment.status)) continue;
        // Web payments need the gateway; tap payments are flagged for a person.
        if (payment.provider !== TAP_TO_PHONE_PROVIDER && !getPaymentProvider()) continue;
        await reverse(payment.id, 'SYSTEM');
      }
    } catch (error) {
      logger.error('Card reversal after sale change failed', { saleId, error });
    }
  },

  // ---------------------------------------------------------------------------
  // Webhooks
  // ---------------------------------------------------------------------------

  /**
   * Verifies and records a gateway webhook. The notification is only a hint:
   * the payment's real status is fetched from the gateway before anything
   * changes, so a forged or stale body cannot move money or status.
   */
  async handleWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    const provider = getPaymentProvider();
    const secret = webhookSecret();
    if (!provider || provider.name !== 'visa-acceptance' || !secret) {
      throw AppError.notFound('Webhook endpoint');
    }
    const header = headers[SIGNATURE_HEADER];
    const check = verifyWebhookSignature({
      header: Array.isArray(header) ? header[0] : header,
      rawBody,
      secretBase64: secret,
    });
    if (!check.valid) {
      logger.warn('Rejected card webhook', { reason: check.reason });
      throw AppError.unauthorized('Invalid webhook signature');
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let body: any;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw AppError.badRequest('Webhook body is not JSON');
    }
    const eventType = typeof body?.eventType === 'string' ? body.eventType.slice(0, 80) : 'unknown';
    const data =
      body?.payload?.data ?? (Array.isArray(body?.payload) ? body.payload[0]?.data : null);
    const transactionId: string | null = typeof data?.id === 'string' ? data.id : null;
    const reference: string | null =
      typeof data?.clientReferenceInformation?.code === 'string'
        ? data.clientReferenceInformation.code
        : null;

    // Same event for the same transaction = a retry: process once.
    const externalId = `${eventType}:${transactionId ?? body?.webhookId ?? 'none'}`.slice(0, 100);
    // Tap to phone results come from the phone, not from this gateway account.
    const matches = (
      await cardPaymentRepository.findManyByProviderIds({
        providerTxnIds: transactionId ? [transactionId] : [],
        references: reference && /^[0-9a-f-]{36}$/i.test(reference) ? [reference] : [],
      })
    ).filter((p) => p.provider !== TAP_TO_PHONE_PROVIDER && onCurrentGateway(p, provider));
    try {
      await cardPaymentRepository.addEvent({
        cardPaymentId: matches[0]?.id ?? null,
        type: 'WEBHOOK',
        source: 'WEBHOOK',
        externalId,
        message: eventType,
        payload: {
          eventType,
          transactionId,
          keyId: check.keyId,
          eventDate: body?.eventDate ?? null,
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') return { duplicate: true };
      throw error;
    }

    for (const payment of matches) {
      runInBackground('webhook', async () => {
        const status = await provider.getStatus({
          reference: payment.id,
          providerTxnId: payment.providerTxnId,
        });
        await applyGatewayState(await load(payment.id), status, 'WEBHOOK');
      });
    }
    return { duplicate: false };
  },

  // ---------------------------------------------------------------------------
  // Reconciliation
  // ---------------------------------------------------------------------------

  /** Resolves stale PENDING payments and reverses card money the books gave back. */
  async reconcile(now = new Date()) {
    const provider = getPaymentProvider();
    const tap = tapToPhoneEnabled();
    if (!provider && !tap) return { checked: 0, reversed: 0, expired: 0 };
    const before = new Date(now.getTime() - env.PAYMENT_PENDING_MINUTES * 60_000);
    let checked = 0;
    let reversed = 0;
    let expired = 0;

    if (tap) {
      const stale = await cardPaymentRepository.findTapStale(
        new Date(now.getTime() - env.TAP_TO_PHONE_CLAIM_MINUTES * 60_000),
        new Date(now.getTime() - env.TAP_TO_PHONE_RESULT_MINUTES * 60_000),
        50,
      );
      for (const payment of stale) {
        try {
          if (await expireTapPayment(payment, now)) expired += 1;
        } catch (error) {
          logger.warn('Tap to phone expiry failed', { paymentId: payment.id, error });
        }
      }
    }

    const pending = provider ? await cardPaymentRepository.findStalePending(before, 50) : [];
    for (const payment of pending) {
      if (!provider) break;
      // Made with other gateway settings: this gateway cannot know it.
      if (!onCurrentGateway(payment, provider)) continue;
      checked += 1;
      try {
        const status = await provider.getStatus({
          reference: payment.id,
          providerTxnId: payment.providerTxnId,
        });
        await recordEvent({
          cardPaymentId: payment.id,
          type: 'RECONCILIATION',
          source: 'RECONCILIATION',
          message: `Status check: ${status.state}`,
          payload: resultPayload(status),
        });
        await applyGatewayState(payment, status, 'RECONCILIATION');
      } catch (error) {
        logger.warn('Card status check failed', { paymentId: payment.id, error });
      }
    }

    for (const payment of await cardPaymentRepository.findNeedingReversal(before, 50)) {
      const isTap = payment.provider === TAP_TO_PHONE_PROVIDER;
      if (!isTap && !provider) continue;
      try {
        if (
          provider &&
          !isTap &&
          onCurrentGateway(payment, provider) &&
          (payment.errorCode === 'REVERSAL_PENDING' || payment.errorCode === 'REVERSAL_FAILED')
        ) {
          // Before retrying, check whether the money already went back (a
          // timed-out void, or a refund made in the gateway portal).
          const status = await provider.getStatus({
            reference: payment.id,
            providerTxnId: payment.providerTxnId,
          });
          if (status.state === 'VOIDED' || status.state === 'REFUNDED') {
            await applyGatewayState(payment, status, 'RECONCILIATION');
            continue;
          }
        }
        const after = await reverse(payment.id, 'RECONCILIATION', {
          errorCode: payment.sale.status === 'HELD' ? 'SALE_NOT_COMPLETED' : 'SALE_REVERSED',
          errorMessage:
            payment.sale.status === 'HELD'
              ? 'The sale was never completed; the charge was given back'
              : 'Given back after the sale was cancelled or returned',
        });
        if (after.status !== payment.status || !after.refundedAmount.equals(payment.refundedAmount))
          reversed += 1;
      } catch (error) {
        logger.warn('Card reversal retry failed', { paymentId: payment.id, error });
      }
    }
    if (checked + reversed + expired > 0) {
      logger.info('Card payment reconciliation', { checked, reversed, expired });
    }
    return { checked, reversed, expired };
  },

  /**
   * Refuses to run against a database holding payments from the other gateway
   * environment (sandbox data in production or the reverse).
   */
  async assertDatabaseEnvironment(): Promise<void> {
    if (!getPaymentProvider() && !tapToPhoneEnabled()) return;
    // Settings → Payments switches environments in place; each payment then
    // stays with its own environment (onCurrentGateway).
    if (paymentConfig().source !== 'env') return;
    const other = await cardPaymentRepository.findOtherEnvironment(paymentEnvironment());
    if (other) {
      throw new Error(
        `PAYMENT_ENV=${gatewayEnvironment()} but this database contains ${other.environment.toLowerCase()} card payments. ` +
          'Keep sandbox and production data in separate databases (DATABASE_URL).',
      );
    }
  },
};

/**
 * Building blocks shared with the tap-to-phone service, which records results
 * reported by the phone through the same status machine, events and checkout.
 */
export const cardPaymentInternals = {
  load,
  transition,
  recordEvent,
  completeSale,
  chargeCurrency,
  assertCanSee,
  expireTapPayment,
  refundTarget,
  onCurrentGateway,
  safeLast4,
  truncate,
};
