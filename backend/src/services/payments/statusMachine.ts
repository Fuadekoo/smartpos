/**
 * Card payment status transitions: the single source of truth for which
 * changes are legal. Every status write goes through assertTransition, so a
 * late webhook can never, say, turn a REFUNDED payment back into APPROVED.
 */
import type { CardPaymentStatus } from '../../generated/prisma/client.js';
import { AppError } from '../../utils/AppError.js';

const TRANSITIONS: Record<CardPaymentStatus, readonly CardPaymentStatus[]> = {
  // CANCELLED: tap to phone only, the cardholder or cashier stopped it on the phone.
  PENDING: ['APPROVED', 'DECLINED', 'FAILED', 'CANCELLED'],
  APPROVED: ['VOIDED', 'PARTIALLY_REFUNDED', 'REFUNDED'],
  PARTIALLY_REFUNDED: ['PARTIALLY_REFUNDED', 'REFUNDED'],
  // A timed-out payment we gave up on can still turn out to be approved at the
  // gateway; that late approval is recorded (and then voided automatically).
  FAILED: ['APPROVED'],
  DECLINED: [],
  CANCELLED: [],
  VOIDED: [],
  REFUNDED: [],
};

export const CARD_PAYMENT_STATUSES = Object.keys(TRANSITIONS) as CardPaymentStatus[];

export function canTransition(from: CardPaymentStatus, to: CardPaymentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: CardPaymentStatus, to: CardPaymentStatus): void {
  if (!canTransition(from, to)) {
    throw AppError.unprocessable(
      'INVALID_PAYMENT_TRANSITION',
      `A ${from.toLowerCase()} card payment cannot become ${to.toLowerCase()}`,
      { from, to },
    );
  }
}

/** No further change is possible. */
export function isTerminal(status: CardPaymentStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

/** Money was taken from the card and not (fully) given back. */
export function holdsFunds(status: CardPaymentStatus): boolean {
  return status === 'APPROVED' || status === 'PARTIALLY_REFUNDED';
}

/**
 * What the cashier's screen should show while polling. `processing` means keep
 * polling; anything else is final for the checkout.
 */
export type CheckoutOutcome =
  'processing' | 'paid' | 'declined' | 'cancelled' | 'failed' | 'voided' | 'refunded' | 'attention';

export function checkoutOutcome(payment: {
  status: CardPaymentStatus;
  errorCode: string | null;
  saleStatus: string;
}): CheckoutOutcome {
  switch (payment.status) {
    case 'PENDING':
      return 'processing';
    case 'APPROVED':
      if (payment.saleStatus !== 'HELD') return 'paid';
      // Approved but the sale could not be completed and the automatic void
      // failed: a supervisor must look at it.
      return payment.errorCode ? 'attention' : 'processing';
    case 'DECLINED':
      return 'declined';
    case 'CANCELLED':
      return 'cancelled';
    case 'FAILED':
      return 'failed';
    case 'VOIDED':
      return 'voided';
    case 'PARTIALLY_REFUNDED':
    case 'REFUNDED':
      return payment.saleStatus === 'HELD' ? 'voided' : 'refunded';
  }
}
