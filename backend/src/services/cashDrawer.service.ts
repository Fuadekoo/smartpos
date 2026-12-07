/**
 * Cash drawer ledger. Every movement of physical cash in an open shift is a
 * CashTransaction with a running balance, so expected cash at shift close is
 * simply the last balance. (Shift open/close lives in the cash register module.)
 */
import type { TxClient } from '../config/database.js';
import type { CashTransactionType } from '../generated/prisma/client.js';
import { cashShiftRepository } from '../repositories/cashShift.repository.js';
import { AppError } from '../utils/AppError.js';
import { roundMoney, toDecimal, type DecimalInput } from '../utils/decimal.js';

/** Types that put cash into the drawer; all others take cash out. */
const CASH_IN: CashTransactionType[] = [
  'OPENING_FLOAT',
  'CASH_SALE',
  'CASH_IN',
  'CUSTOMER_PAYMENT',
];

export const cashDrawerService = {
  isInflow: (type: CashTransactionType) => CASH_IN.includes(type),

  async record(
    tx: TxClient,
    input: {
      cashShiftId: string;
      type: CashTransactionType;
      amount: DecimalInput;
      createdById: string;
      saleId?: string | null;
      referenceType?: string | null;
      referenceId?: string | null;
      reason?: string | null;
    },
  ) {
    const amount = roundMoney(input.amount);
    if (amount.lessThanOrEqualTo(0)) return null;
    const shift = await cashShiftRepository.lock(tx, input.cashShiftId);
    if (!shift) throw AppError.notFound('Cash shift');
    if (shift.status !== 'OPEN')
      throw AppError.unprocessable('SHIFT_CLOSED', 'The cash shift is closed');

    const last = await cashShiftRepository.lastTransaction(input.cashShiftId, tx);
    const previous = toDecimal(last?.balanceAfter ?? shift.openingBalance);
    const balanceAfter = CASH_IN.includes(input.type)
      ? previous.plus(amount)
      : previous.minus(amount);
    if (balanceAfter.isNegative()) {
      throw AppError.unprocessable(
        'INSUFFICIENT_CASH_IN_DRAWER',
        'Not enough cash in the drawer for this payout',
        {
          drawerBalance: previous.toFixed(2),
          requested: amount.toFixed(2),
        },
      );
    }
    return cashShiftRepository.createTransaction(
      {
        cashShiftId: input.cashShiftId,
        type: input.type,
        amount,
        balanceAfter,
        saleId: input.saleId ?? null,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        reason: input.reason ?? null,
        createdById: input.createdById,
      },
      tx,
    );
  },
};
