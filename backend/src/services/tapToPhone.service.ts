/**
 * Tap to phone: an Android phone (the companion app) charges the card on its
 * own NFC reader, using the Visa Acceptance Devices "Tap to Pay on Android" SDK.
 *
 * Flow:
 *   1. Web POS: POST /orders/:id/pay-card (Idempotency-Key). The cart is locked
 *      and re-priced, the amount is checked against its total, and a PENDING
 *      CardPayment (provider "tap-to-phone") is saved. Nothing is charged yet.
 *   2. Phone: GET /payments/pending lists it; POST /payments/:id/claim takes
 *      it for that one device (two phones can never charge the same order) and
 *      returns the amount to charge, which comes from this server only.
 *   3. Phone: the SDK charges the card, then POST /payments/:id/result reports
 *      APPROVED / DECLINED / CANCELLED / FAILED. Reporting again is harmless.
 *      APPROVED → the sale is completed by the normal checkout with a CARD
 *      tender, under the cashier who started it (their shift and drawer).
 *   4. Web POS polls GET /payments/:id until `outcome` is final.
 *
 * Trust: the result comes from the phone, not from the gateway. It is only
 * accepted from the claiming device and user, every step is in the payment's
 * event trail and the audit log, and a supervisor checks each payment against
 * the Business Center's reports ("Mark as checked", POST /card-payments/:id/verify).
 *
 * Terminals: only phones paired in Settings → Terminals (and not turned off)
 * can get the key, list or claim payments (device.service.ts). Reporting a
 * result is always allowed for the phone that claimed: money may have moved.
 *
 * Never stored: card numbers, track data, PIN, CVV. Only the last four digits.
 */
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  cardPaymentRepository,
  type CardPaymentRecord,
} from '../repositories/cardPayment.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope } from '../utils/branchAccess.js';
import { formatMoney, toDecimal } from '../utils/decimal.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  ClaimTapPaymentInput,
  PayCardInput,
  PendingTapPaymentsQuery,
  TapResultInput,
  VerifyCardPaymentInput,
} from '../validators/tapToPhone.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { buildAuthUser } from './auth.service.js';
import { deviceService } from './device.service.js';
import { cardPaymentInternals, toCardPaymentDto } from './cardPayment.service.js';
import {
  gatewayEnvironment,
  paymentEnvironment,
  TAP_TO_PHONE_PROVIDER,
  tapToPhoneCredentials,
  tapToPhoneMode,
} from './payments/providerFactory.js';
import { holdsFunds } from './payments/statusMachine.js';
import { posService, SALE_TX } from './pos.service.js';
import { allocatePayments } from './saleCalculator.service.js';

const {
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
} = cardPaymentInternals;

type ReportedResult = TapResultInput['result'];

function requireTapToPhone() {
  const mode = tapToPhoneMode();
  if (mode === 'disabled') {
    throw AppError.unprocessable('TAP_TO_PHONE_DISABLED', 'Tap to phone payments are not enabled');
  }
  return mode;
}

async function loadTap(id: string): Promise<CardPaymentRecord> {
  const payment = await load(id);
  if (payment.provider !== TAP_TO_PHONE_PROVIDER) throw AppError.notFound('Tap to phone payment');
  return payment;
}

const claimWindowStart = (now = Date.now()) =>
  new Date(now - env.TAP_TO_PHONE_CLAIM_MINUTES * 60_000);

/** What the phone needs to charge: the amount always comes from this server. */
function chargeDetails(p: CardPaymentRecord) {
  return {
    paymentId: p.id,
    amount: formatMoney(p.amount),
    currency: p.currency,
    invoiceNumber: p.sale.invoiceNumber,
    /** Shown on the phone and sent to the SDK as the payment's reference. */
    reference: p.id,
    cashier: `${p.initiatedBy.firstName} ${p.initiatedBy.lastName}`.trim(),
    createdAt: p.createdAt,
    claimedAt: p.claimedAt,
    claimExpiresAt: new Date(p.createdAt.getTime() + env.TAP_TO_PHONE_CLAIM_MINUTES * 60_000),
  };
}

/** The web cashier who started the payment: the sale is recorded under them. */
async function initiator(payment: CardPaymentRecord): Promise<AuthUser> {
  const record = await userRepository.findAuthById(payment.initiatedById);
  if (!record) throw AppError.notFound('Cashier');
  return buildAuthUser(record);
}

const STATUS_FOR: Record<ReportedResult, 'APPROVED' | 'DECLINED' | 'CANCELLED' | 'FAILED'> = {
  APPROVED: 'APPROVED',
  DECLINED: 'DECLINED',
  CANCELLED: 'CANCELLED',
  FAILED: 'FAILED',
};

/** Raises the "check the Business Center" flag (a person must look at it). */
async function flag(payment: CardPaymentRecord, message: string, payload: Prisma.InputJsonValue) {
  await cardPaymentRepository.update(payment.id, {
    errorCode: 'CHECK_GATEWAY',
    errorMessage: truncate(message, 255),
  });
  await recordEvent({
    cardPaymentId: payment.id,
    type: 'PROVIDER_ERROR',
    source: 'DEVICE',
    message,
    payload,
  });
}

export const tapToPhoneService = {
  /**
   * Settings for the phone, including the SDK's merchant id and secret key in
   * sdk mode. Only for signed-in sellers; never cached or logged. Every issue
   * is in the audit log with the device id.
   */
  async deviceConfig(deviceId: string, actor: AuthUser, ctx: RequestContext) {
    const mode = requireTapToPhone();
    const device = await deviceService.requirePaired(deviceId, actor, ctx);
    const branchId = device.branchId ?? actor.defaultBranchId ?? actor.branchIds[0] ?? null;
    const sdk = mode === 'sdk' ? tapToPhoneCredentials() : null;
    if (mode === 'sdk' && !sdk) {
      // Startup validation normally prevents this.
      throw AppError.serviceUnavailable('Tap to phone is not configured on the server');
    }
    if (sdk) {
      await auditService.recordSafely(ctx, {
        action: AUDIT_ACTIONS.TAP_TO_PHONE_KEY_ISSUED,
        entityType: 'Device',
        entityId: null,
        branchId,
        metadata: { deviceId, terminal: device.name },
      });
    }
    return {
      mode,
      environment: gatewayEnvironment(),
      testMode: mode === 'mock' || gatewayEnvironment() === 'sandbox',
      /** The SDK's ProviderMode: TEST against the sandbox, LIVE in production. */
      providerMode: gatewayEnvironment() === 'production' ? ('LIVE' as const) : ('TEST' as const),
      merchantId: sdk?.merchantId ?? null,
      merchantSecret: sdk?.merchantSecret ?? null,
      currency: await chargeCurrency(branchId),
      terminal: { id: device.id, name: device.name, branch: device.branch },
      claimMinutes: env.TAP_TO_PHONE_CLAIM_MINUTES,
      resultMinutes: env.TAP_TO_PHONE_RESULT_MINUTES,
    };
  },

  /** Web POS: asks a phone to charge the card for this open cart. */
  async payCard(
    saleId: string,
    input: PayCardInput,
    idempotencyKey: string,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    requireTapToPhone();

    const replay = async () => {
      const existing = await cardPaymentRepository.findByIdempotencyKey(idempotencyKey);
      if (!existing) return null;
      if (
        existing.initiatedById !== actor.id ||
        existing.saleId !== saleId ||
        existing.provider !== TAP_TO_PHONE_PROVIDER
      ) {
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
    let amount = '';
    let currency = '';
    try {
      await withTransaction(async (tx) => {
        const cart = await posService.lockAndPriceCart(tx, saleId, actor);
        if (cart.cashierId !== actor.id) {
          throw AppError.forbidden('Only the cashier who owns this cart can take its payment');
        }
        if (cart.itemCount === 0) {
          throw AppError.unprocessable('EMPTY_CART', 'Add at least one item before checkout');
        }
        const active = await cardPaymentRepository.findActiveForSale(saleId, tx);
        if (active.length > 0) {
          throw new AppError(
            409,
            'CARD_PAYMENT_IN_PROGRESS',
            'A card payment for this sale is already in progress',
            { cardPaymentId: active[0]!.id },
          );
        }
        // Server-side amount: the rest of the total after the other tenders,
        // or the amount asked for, checked against the total either way.
        const others = input.otherTenders.reduce(
          (sum, t) => sum.plus(toDecimal(t.amount)),
          toDecimal(0),
        );
        const charge = input.amount ? toDecimal(input.amount) : cart.grandTotal.minus(others);
        if (charge.lessThanOrEqualTo(0)) {
          throw AppError.unprocessable('NOTHING_TO_CHARGE', 'Nothing is left to pay by card');
        }
        amount = charge.toFixed(2);
        allocatePayments(cart.grandTotal, [...input.otherTenders, { method: 'CARD', amount }]);
        currency = await chargeCurrency(cart.branchId, tx);

        await cardPaymentRepository.create(
          {
            id,
            saleId,
            amount: toDecimal(amount),
            currency,
            provider: TAP_TO_PHONE_PROVIDER,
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
            message: `Tap to phone payment of ${amount} ${currency} requested`,
          },
          tx,
        );
      }, SALE_TX);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        const winner = await replay();
        if (winner) return winner;
      }
      throw error;
    }
    logger.info('Tap to phone payment requested', { paymentId: id, requestId: ctx.requestId });
    return { payment: toCardPaymentDto(await load(id)), replayed: false };
  },

  /** Phone: payments waiting for a tap in the user's branches. */
  async pending(query: PendingTapPaymentsQuery, actor: AuthUser, ctx: RequestContext) {
    requireTapToPhone();
    const device = await deviceService.requirePaired(query.deviceId, actor, ctx);
    // A terminal set to one branch only sees that branch's payments.
    const items = await cardPaymentRepository.findTapPending({
      branch: branchScope(actor, device.branchId ?? query.branchId),
      deviceId: query.deviceId,
      createdAfter: claimWindowStart(),
    });
    return items.map((p) => ({
      ...chargeDetails(p),
      claimedByThisDevice: p.claimedDeviceId === query.deviceId,
    }));
  },

  /**
   * Phone: takes a payment for this device before charging. Repeating it from
   * the same device and user is fine (e.g. after the app restarted).
   */
  async claim(id: string, input: ClaimTapPaymentInput, actor: AuthUser, ctx: RequestContext) {
    requireTapToPhone();
    const device = await deviceService.requirePaired(input.deviceId, actor, ctx);
    let payment = await loadTap(id);
    assertBranchAccess(actor, payment.sale.branchId);
    if (device.branchId && device.branchId !== payment.sale.branchId) {
      throw new AppError(
        409,
        'WRONG_BRANCH_TERMINAL',
        `This payment is for another branch; this terminal is set to ${device.branch?.name ?? 'one branch'}`,
      );
    }
    if (await expireTapPayment(payment, new Date())) payment = await loadTap(id);
    if (payment.status !== 'PENDING') {
      throw new AppError(409, 'PAYMENT_NOT_PENDING', 'This payment is no longer waiting', {
        status: payment.status,
      });
    }
    const already = payment.claimedDeviceId === input.deviceId && payment.claimedById === actor.id;
    if (!already) {
      const won = await cardPaymentRepository.claim(id, {
        userId: actor.id,
        deviceId: input.deviceId,
        createdAfter: claimWindowStart(),
      });
      if (!won) {
        throw new AppError(
          409,
          'CLAIMED_BY_ANOTHER_DEVICE',
          'Another phone is already taking this payment',
        );
      }
      await recordEvent({
        cardPaymentId: id,
        type: 'CLAIMED',
        source: 'DEVICE',
        message: `Taken by a phone (${actor.firstName} ${actor.lastName})`.trim(),
        payload: { deviceId: input.deviceId, userId: actor.id, requestId: ctx.requestId },
      });
    }
    return chargeDetails(await loadTap(id));
  },

  /**
   * Phone: reports what the SDK said. Idempotent: the same report again
   * returns the payment unchanged. Only the claiming device and user may report.
   */
  async reportResult(id: string, input: TapResultInput, actor: AuthUser, ctx: RequestContext) {
    requireTapToPhone();
    const payment = await loadTap(id);
    assertBranchAccess(actor, payment.sale.branchId);
    if (payment.claimedDeviceId !== input.deviceId || payment.claimedById !== actor.id) {
      throw AppError.forbidden('Only the phone that took this payment can report its result');
    }

    const to = STATUS_FOR[input.result];
    const reported = {
      result: input.result,
      transactionId: input.transactionId ?? null,
      errorCode: input.errorCode ?? null,
      amount: input.amount ?? null,
      currency: input.currency ?? null,
      deviceId: input.deviceId,
      requestId: ctx.requestId,
    } satisfies Prisma.InputJsonValue;

    // The same report again (lost response, app restarted): nothing changes.
    if (
      payment.status === to &&
      (to !== 'APPROVED' || payment.providerTxnId === (input.transactionId ?? null))
    ) {
      return { payment: toCardPaymentDto(payment), replayed: true };
    }

    const details = {
      maskedPan: safeLast4(input.last4),
      cardBrand: truncate(input.cardBrand, 20),
      providerTxnId: truncate(input.transactionId, 64),
      authCode: truncate(input.authCode, 16),
    };

    if (to === 'APPROVED') {
      // PENDING, or FAILED after the phone went quiet: a late approval still counts.
      if (payment.status !== 'PENDING' && payment.status !== 'FAILED') {
        await flag(
          payment,
          `The phone reported an approval after this payment was ${payment.status.toLowerCase()}. Check the Business Center and refund if charged.`,
          reported,
        );
        throw new AppError(409, 'RESULT_CONFLICT', 'This payment already has a different result', {
          status: payment.status,
        });
      }
      if (details.providerTxnId) {
        const clash = await cardPaymentRepository.findManyByProviderIds({
          providerTxnIds: [details.providerTxnId],
          references: [],
        });
        if (clash.some((p) => p.id !== payment.id)) {
          throw AppError.conflict('This transaction was already reported for another payment');
        }
      }
      const changed = await transition(
        payment,
        'APPROVED',
        { ...details, approvedAt: new Date(), errorCode: null, errorMessage: null },
        { source: 'DEVICE', message: 'Approved on the phone', payload: reported },
      );
      if (!changed) return { payment: toCardPaymentDto(await loadTap(id)), replayed: true };

      const approved = await loadTap(id);
      const amountMatches =
        (!input.amount || toDecimal(input.amount).equals(approved.amount)) &&
        (!input.currency || input.currency === approved.currency);
      if (!amountMatches) {
        await flag(
          approved,
          `The phone charged ${input.amount ?? '?'} ${input.currency ?? ''} but ${formatMoney(approved.amount)} ${approved.currency} was requested. Refund it in the Business Center.`,
          reported,
        );
      } else if (approved.sale.status === 'HELD') {
        await completeSale(id, await initiator(approved), ctx);
      } else {
        // The cart was finished or discarded while the phone was charging.
        await flag(
          approved,
          `Approved after the sale was ${approved.sale.status.toLowerCase()}. Refund ${formatMoney(approved.amount)} ${approved.currency} in the Business Center.`,
          reported,
        );
      }
      return { payment: toCardPaymentDto(await loadTap(id)), replayed: false };
    }

    // DECLINED / CANCELLED / FAILED: no money was taken.
    const failure = {
      errorCode: truncate(input.errorCode ?? input.result, 64),
      errorMessage: truncate(
        input.message ??
          (input.result === 'CANCELLED' ? 'Cancelled on the phone' : 'Not approved on the phone'),
        255,
      ),
    };
    if (payment.status === 'PENDING') {
      await transition(
        payment,
        to,
        { ...details, ...failure },
        { source: 'DEVICE', message: failure.errorMessage, payload: reported },
      );
      return { payment: toCardPaymentDto(await loadTap(id)), replayed: false };
    }
    if (payment.status === 'FAILED') {
      // We gave up waiting; the phone now confirms nothing was charged.
      await cardPaymentRepository.update(id, failure);
      await recordEvent({
        cardPaymentId: id,
        type: 'STATUS_CHANGED',
        source: 'DEVICE',
        message: `Late result from the phone: ${input.result}`,
        payload: reported,
      });
      return { payment: toCardPaymentDto(await loadTap(id)), replayed: false };
    }
    await recordEvent({
      cardPaymentId: id,
      type: 'PROVIDER_ERROR',
      source: 'DEVICE',
      message: `Ignored ${input.result} from the phone: the payment is already ${payment.status}`,
      payload: reported,
    });
    throw new AppError(409, 'RESULT_CONFLICT', 'This payment already has a different result', {
      status: payment.status,
    });
  },

  /**
   * Web POS: withdraws a request no phone has taken yet (e.g. the phone is off).
   * Once a phone claimed it, only the phone can end it: it may be charging.
   */
  async cancel(id: string, actor: AuthUser) {
    const payment = await loadTap(id);
    assertBranchAccess(actor, payment.sale.branchId);
    if (payment.initiatedById !== actor.id) {
      throw AppError.forbidden('Only the cashier who asked for this payment can cancel it');
    }
    if (payment.status === 'CANCELLED') return toCardPaymentDto(payment);
    const cancelled = await withTransaction(async (tx) => {
      const changed = await cardPaymentRepository.cancelUnclaimed(id, tx);
      if (changed) {
        await cardPaymentRepository.addEvent(
          {
            cardPaymentId: id,
            type: 'STATUS_CHANGED',
            source: 'API',
            fromStatus: 'PENDING',
            toStatus: 'CANCELLED',
            message: 'Cancelled at the till before a phone took it',
          },
          tx,
        );
      }
      return changed;
    });
    if (!cancelled) {
      throw new AppError(
        409,
        'PHONE_ALREADY_CHARGING',
        'A phone has already taken this payment: finish or cancel it on the phone',
      );
    }
    return toCardPaymentDto(await loadTap(id));
  },

  /** Web POS / phone: the payment's status (poll this). */
  async getStatus(id: string, actor: AuthUser) {
    let payment = await loadTap(id);
    // The phone that claimed it may always read it.
    if (payment.claimedById !== actor.id) assertCanSee(payment, actor);
    else assertBranchAccess(actor, payment.sale.branchId);
    if (await expireTapPayment(payment, new Date())) payment = await loadTap(id);
    return toCardPaymentDto(payment);
  },

  /**
   * Supervisor: ticks a tap payment off against the Business Center's reports.
   * When money was given back there, records how much (the payment then shows
   * as refunded and stops asking for attention).
   */
  async verify(id: string, input: VerifyCardPaymentInput, actor: AuthUser, ctx: RequestContext) {
    const payment = await load(id);
    assertBranchAccess(actor, payment.sale.branchId);
    // Checked by hand: tap payments, and web payments made with earlier gateway
    // settings (test mode before going live), which this gateway cannot reach.
    if (payment.provider !== TAP_TO_PHONE_PROVIDER && onCurrentGateway(payment)) {
      throw AppError.unprocessable(
        'NOT_TAP_TO_PHONE',
        'Only tap to phone payments are checked by hand; web card payments are checked with the gateway automatically',
      );
    }
    if (payment.status === 'PENDING') {
      throw AppError.unprocessable('STILL_PENDING', 'Wait for the phone to report a result');
    }

    if (input.refundedAmount) {
      if (!holdsFunds(payment.status)) {
        throw AppError.unprocessable('NOT_REFUNDABLE', 'This payment holds no money to refund');
      }
      const total = payment.refundedAmount.plus(toDecimal(input.refundedAmount));
      if (total.greaterThan(payment.amount)) {
        throw AppError.unprocessable(
          'REFUND_TOO_LARGE',
          `At most ${payment.amount.minus(payment.refundedAmount).toFixed(2)} can still be refunded`,
        );
      }
      const changed = await transition(
        payment,
        total.equals(payment.amount) ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
        { refundedAmount: total, errorCode: null, errorMessage: null },
        {
          source: 'API',
          message: `Refund of ${toDecimal(input.refundedAmount).toFixed(2)} ${payment.currency} recorded (made in the Business Center)`,
          payload: { refundedAmount: input.refundedAmount, userId: actor.id },
        },
      );
      if (!changed) throw AppError.conflict('The payment changed meanwhile; reload and try again');
    } else if (holdsFunds(payment.status) && payment.errorCode === 'CHECK_GATEWAY') {
      const owed = (await refundTarget(payment)).minus(payment.refundedAmount);
      if (payment.sale.status === 'HELD' || owed.greaterThan(0)) {
        throw AppError.unprocessable(
          'RECORD_REFUND',
          'This payment is owed back to the customer: refund it in the Business Center and enter the amount',
        );
      }
    }

    await cardPaymentRepository.update(id, {
      verifiedById: actor.id,
      verifiedAt: new Date(),
      // Checked by a person: the flag has done its job.
      ...(payment.errorCode === 'CHECK_GATEWAY' && !input.refundedAmount
        ? { errorCode: null, errorMessage: null }
        : {}),
    });
    await recordEvent({
      cardPaymentId: id,
      type: 'VERIFIED',
      source: 'API',
      message: truncate(`Checked against the Business Center: ${input.note}`, 500),
      payload: { userId: actor.id, refundedAmount: input.refundedAmount ?? null },
    });
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CARD_PAYMENT_VERIFIED,
      entityType: 'CardPayment',
      entityId: id,
      branchId: payment.sale.branchId,
      metadata: {
        note: input.note,
        status: payment.status,
        amount: formatMoney(payment.amount),
        refundedAmount: input.refundedAmount ?? null,
      },
    });
    return toCardPaymentDto(await load(id));
  },
};
