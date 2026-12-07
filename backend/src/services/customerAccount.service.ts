/**
 * Customer account (receivable) and loyalty points. Every balance change
 * locks the customer row and writes a ledger line with the running balance,
 * so account statements always reconcile with currentBalance.
 */
import type { TxClient } from '../config/database.js';
import type { LedgerEntryType, LoyaltyTransactionType } from '../generated/prisma/client.js';
import { customerRepository, type LockedCustomer } from '../repositories/customer.repository.js';
import { AppError } from '../utils/AppError.js';
import { Decimal, roundMoney, toDecimal, type DecimalInput } from '../utils/decimal.js';

interface LedgerReference {
  entryType: LedgerEntryType;
  referenceType: string;
  referenceId: string;
  referenceNo?: string | null;
  description?: string | null;
}

async function lockActive(tx: TxClient, customerId: string): Promise<LockedCustomer> {
  const customer = await customerRepository.lock(tx, customerId);
  if (!customer || customer.deletedAt)
    throw AppError.unprocessable('INVALID_CUSTOMER', 'Customer does not exist');
  return customer;
}

export const customerAccountService = {
  /** Increase what the customer owes (credit sale). Enforces the credit limit. */
  async charge(
    tx: TxClient,
    customerId: string,
    amount: DecimalInput,
    ref: LedgerReference,
  ): Promise<Decimal> {
    const value = roundMoney(amount);
    const customer = await lockActive(tx, customerId);
    if (!customer.isActive)
      throw AppError.unprocessable('CUSTOMER_INACTIVE', 'Customer account is inactive');
    const newBalance = toDecimal(customer.currentBalance).plus(value);
    if (newBalance.greaterThan(customer.creditLimit)) {
      throw AppError.unprocessable(
        'CREDIT_LIMIT_EXCEEDED',
        `Credit limit exceeded for ${customer.name}`,
        {
          creditLimit: customer.creditLimit.toFixed(2),
          currentBalance: customer.currentBalance.toFixed(2),
          requested: value.toFixed(2),
          available: Decimal.max(
            toDecimal(customer.creditLimit).minus(customer.currentBalance),
            0,
          ).toFixed(2),
        },
      );
    }
    await customerRepository.update(customerId, { currentBalance: newBalance }, tx);
    await customerRepository.addLedgerEntry(
      {
        customerId,
        debit: value,
        credit: 0,
        balanceAfter: newBalance,
        ...ref,
        referenceNo: ref.referenceNo ?? null,
        description: ref.description ?? null,
      },
      tx,
    );
    return newBalance;
  },

  /** Decrease what the customer owes (payment, return, cancellation). */
  async credit(
    tx: TxClient,
    customerId: string,
    amount: DecimalInput,
    ref: LedgerReference,
  ): Promise<Decimal> {
    const value = roundMoney(amount);
    const customer = await lockActive(tx, customerId);
    const newBalance = toDecimal(customer.currentBalance).minus(value);
    await customerRepository.update(customerId, { currentBalance: newBalance }, tx);
    await customerRepository.addLedgerEntry(
      {
        customerId,
        debit: 0,
        credit: value,
        balanceAfter: newBalance,
        ...ref,
        referenceNo: ref.referenceNo ?? null,
        description: ref.description ?? null,
      },
      tx,
    );
    return newBalance;
  },

  /** Adds (positive) or removes (negative) loyalty points; never below zero. */
  async adjustLoyalty(
    tx: TxClient,
    customerId: string,
    points: DecimalInput,
    type: LoyaltyTransactionType,
    saleId: string | null,
    note?: string,
  ): Promise<void> {
    const delta = roundMoney(points);
    if (delta.isZero()) return;
    const customer = await lockActive(tx, customerId);
    const balance = Decimal.max(toDecimal(customer.loyaltyPoints).plus(delta), 0);
    const applied = balance.minus(customer.loyaltyPoints);
    if (applied.isZero()) return;
    await customerRepository.update(customerId, { loyaltyPoints: balance }, tx);
    await customerRepository.addLoyaltyTransaction(
      { customerId, saleId, type, points: applied, balanceAfter: balance, note: note ?? null },
      tx,
    );
  },
};
