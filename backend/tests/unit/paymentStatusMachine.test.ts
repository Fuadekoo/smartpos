import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  CARD_PAYMENT_STATUSES,
  checkoutOutcome,
  holdsFunds,
  isTerminal,
} from '../../src/services/payments/statusMachine.js';
import { AppError } from '../../src/utils/AppError.js';

describe('card payment status transitions', () => {
  it.each([
    ['PENDING', 'APPROVED'],
    ['PENDING', 'DECLINED'],
    ['PENDING', 'FAILED'],
    ['PENDING', 'CANCELLED'], // tap to phone: stopped on the phone
    ['APPROVED', 'VOIDED'],
    ['APPROVED', 'PARTIALLY_REFUNDED'],
    ['APPROVED', 'REFUNDED'],
    ['PARTIALLY_REFUNDED', 'PARTIALLY_REFUNDED'],
    ['PARTIALLY_REFUNDED', 'REFUNDED'],
    ['FAILED', 'APPROVED'], // late approval found by reconciliation
  ] as const)('allows %s → %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  it.each([
    ['PENDING', 'VOIDED'],
    ['PENDING', 'REFUNDED'],
    ['APPROVED', 'PENDING'],
    ['APPROVED', 'DECLINED'],
    ['DECLINED', 'APPROVED'],
    ['VOIDED', 'APPROVED'],
    ['REFUNDED', 'APPROVED'],
    ['REFUNDED', 'PARTIALLY_REFUNDED'],
    ['PARTIALLY_REFUNDED', 'VOIDED'],
    ['FAILED', 'DECLINED'],
    ['CANCELLED', 'APPROVED'],
    ['CANCELLED', 'PENDING'],
    ['APPROVED', 'CANCELLED'],
  ] as const)('rejects %s → %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    try {
      assertTransition(from, to);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('INVALID_PAYMENT_TRANSITION');
      expect((error as AppError).statusCode).toBe(422);
    }
  });

  it('never leaves a terminal status', () => {
    const terminal = CARD_PAYMENT_STATUSES.filter(isTerminal);
    expect(terminal.sort()).toEqual(['CANCELLED', 'DECLINED', 'REFUNDED', 'VOIDED']);
    for (const from of terminal) {
      for (const to of CARD_PAYMENT_STATUSES) expect(canTransition(from, to)).toBe(false);
    }
  });

  it('knows which statuses still hold the customer’s money', () => {
    expect(CARD_PAYMENT_STATUSES.filter(holdsFunds).sort()).toEqual([
      'APPROVED',
      'PARTIALLY_REFUNDED',
    ]);
  });
});

describe('checkout outcome (what the polling cashier sees)', () => {
  const outcome = (status: never, saleStatus = 'HELD', errorCode: string | null = null) =>
    checkoutOutcome({ status, saleStatus, errorCode });

  it('keeps polling while pending or while an approved sale is being completed', () => {
    expect(outcome('PENDING' as never)).toBe('processing');
    expect(outcome('APPROVED' as never, 'HELD')).toBe('processing');
  });

  it('is paid once the approved sale is completed', () => {
    expect(outcome('APPROVED' as never, 'COMPLETED')).toBe('paid');
  });

  it('asks for attention when an approval could not be completed nor voided', () => {
    expect(outcome('APPROVED' as never, 'HELD', 'REVERSAL_FAILED')).toBe('attention');
    // Tap to phone: approved on the phone but must be refunded by a person.
    expect(outcome('APPROVED' as never, 'HELD', 'CHECK_GATEWAY')).toBe('attention');
  });

  it('maps final statuses', () => {
    expect(outcome('DECLINED' as never)).toBe('declined');
    expect(outcome('CANCELLED' as never)).toBe('cancelled');
    expect(outcome('FAILED' as never)).toBe('failed');
    expect(outcome('VOIDED' as never)).toBe('voided');
    expect(outcome('REFUNDED' as never, 'HELD')).toBe('voided');
    expect(outcome('REFUNDED' as never, 'CANCELLED')).toBe('refunded');
    expect(outcome('PARTIALLY_REFUNDED' as never, 'PARTIALLY_RETURNED')).toBe('refunded');
  });
});
