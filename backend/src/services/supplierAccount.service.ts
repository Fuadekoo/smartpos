/**
 * Supplier account (payable). Credit increases what we owe (goods received,
 * opening balance); debit decreases it (payments, returns). Each change locks
 * the supplier row and writes a ledger line with the running balance, so the
 * statement always reconciles with currentBalance.
 */
import type { TxClient } from '../config/database.js';
import type { LedgerEntryType } from '../generated/prisma/client.js';
import { supplierRepository } from '../repositories/supplier.repository.js';
import { AppError } from '../utils/AppError.js';
import { roundMoney, toDecimal, type Decimal, type DecimalInput } from '../utils/decimal.js';

interface LedgerReference {
  entryType: LedgerEntryType;
  referenceType: string;
  referenceId: string;
  referenceNo?: string | null;
  description?: string | null;
}

async function post(
  tx: TxClient,
  supplierId: string,
  amount: DecimalInput,
  side: 'debit' | 'credit',
  ref: LedgerReference,
): Promise<Decimal> {
  const value = roundMoney(amount);
  if (value.lessThanOrEqualTo(0)) throw new Error('Ledger amount must be positive');
  const supplier = await supplierRepository.lock(tx, supplierId);
  if (!supplier || supplier.deletedAt)
    throw AppError.unprocessable('INVALID_SUPPLIER', 'Supplier does not exist');
  const balance = toDecimal(supplier.currentBalance);
  const newBalance = side === 'credit' ? balance.plus(value) : balance.minus(value);
  await supplierRepository.update(supplierId, { currentBalance: newBalance }, tx);
  await supplierRepository.addLedgerEntry(
    {
      supplierId,
      debit: side === 'debit' ? value : 0,
      credit: side === 'credit' ? value : 0,
      balanceAfter: newBalance,
      entryType: ref.entryType,
      referenceType: ref.referenceType,
      referenceId: ref.referenceId,
      referenceNo: ref.referenceNo ?? null,
      description: ref.description ?? null,
    },
    tx,
  );
  return newBalance;
}

export const supplierAccountService = {
  /** We owe more (goods received, opening balance). */
  increasePayable: (tx: TxClient, supplierId: string, amount: DecimalInput, ref: LedgerReference) =>
    post(tx, supplierId, amount, 'credit', ref),

  /** We owe less (payment made, goods returned). */
  decreasePayable: (tx: TxClient, supplierId: string, amount: DecimalInput, ref: LedgerReference) =>
    post(tx, supplierId, amount, 'debit', ref),
};
