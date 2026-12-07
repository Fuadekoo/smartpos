import { fuzzyWhere } from '../utils/fuzzySearch.js';
import { randomUUID } from 'node:crypto';
import { PERMISSIONS } from '../constants/permissions.js';
import { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { cashShiftRepository } from '../repositories/cashShift.repository.js';
import {
  customerRepository,
  type CustomerPaymentRecord,
  type CustomerRecord,
} from '../repositories/customer.repository.js';
import { documentSequenceRepository } from '../repositories/documentSequence.repository.js';
import { saleRepository } from '../repositories/sale.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { branchScope, resolveBranchId } from '../utils/branchAccess.js';
import {
  Decimal,
  formatMoney,
  minDecimal,
  roundMoney,
  sum,
  toDecimal,
  ZERO,
} from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateCustomerInput,
  CreateCustomerPaymentInput,
  CustomerHistoryQuery,
  ListCustomersQuery,
  UpdateCustomerInput,
} from '../validators/customer.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { cashDrawerService } from './cashDrawer.service.js';
import { customerAccountService } from './customerAccount.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { toSaleSummaryDto } from './pos.service.js';

const TX = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeoutMs: 30_000 };

export function toCustomerDto(c: CustomerRecord) {
  return {
    id: c.id,
    code: c.code,
    type: c.type,
    name: c.name,
    phone: c.phone,
    email: c.email,
    address: c.address,
    city: c.city,
    tinNumber: c.tinNumber,
    loyaltyCardNo: c.loyaltyCardNo,
    creditLimit: formatMoney(c.creditLimit),
    currentBalance: formatMoney(c.currentBalance),
    availableCredit: formatMoney(Decimal.max(c.creditLimit.minus(c.currentBalance), 0)),
    loyaltyPoints: formatMoney(c.loyaltyPoints),
    notes: c.notes,
    isActive: c.isActive,
    registeredBranch: c.registeredBranch,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function toCustomerPaymentDto(p: CustomerPaymentRecord) {
  return {
    id: p.id,
    paymentNumber: p.paymentNumber,
    amount: formatMoney(p.amount),
    method: p.method,
    reference: p.reference,
    provider: p.provider,
    note: p.note,
    paidAt: p.paidAt,
    sale: p.sale,
    branch: p.branch,
    receivedBy: { id: p.receivedBy.id, name: `${p.receivedBy.firstName} ${p.receivedBy.lastName}` },
  };
}

const PROFILE_FIELDS = [
  'type',
  'name',
  'phone',
  'email',
  'address',
  'city',
  'tinNumber',
  'loyaltyCardNo',
  'notes',
  'isActive',
] as const;

const canManageCredit = (actor: AuthUser) =>
  actor.isAdmin || actor.permissions.has(PERMISSIONS.CUSTOMERS_CREDIT);

function assertCreditPermission(actor: AuthUser) {
  if (!canManageCredit(actor)) {
    throw new AppError(
      403,
      'CREDIT_NOT_ALLOWED',
      'Setting credit limits or balances requires customers:credit',
      {
        required: [PERMISSIONS.CUSTOMERS_CREDIT],
      },
    );
  }
}

async function loadCustomer(id: string): Promise<CustomerRecord> {
  const customer = await customerRepository.findById(id);
  if (!customer) throw AppError.notFound('Customer');
  return customer;
}

export const customerService = {
  async list(query: ListCustomersQuery) {
    const where: Prisma.CustomerWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.type) where.type = query.type;
    if (query.hasBalance) where.currentBalance = { gt: 0 };
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        ...(await fuzzyWhere('customers', query.search)),
        { code: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search } },
        { loyaltyCardNo: { equals: query.search } },
        { tinNumber: { contains: query.search } },
      ];
    }
    const { items, total } = await customerRepository.list({
      where,
      orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
      ...toSkipTake(query),
    });
    return { items: items.map(toCustomerDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string) {
    const customer = await loadCustomer(id);
    const stats = await customerRepository.stats(id);
    return {
      ...toCustomerDto(customer),
      stats: {
        saleCount: stats.saleCount,
        totalSpent: formatMoney(stats.totalSpent ?? ZERO),
        totalRefunded: formatMoney(stats.totalRefunded ?? ZERO),
        lastPurchaseAt: stats.lastPurchaseAt,
      },
    };
  },

  async create(input: CreateCustomerInput, actor: AuthUser, ctx: RequestContext) {
    const hasCredit = Boolean(input.creditLimit && toDecimal(input.creditLimit).greaterThan(0));
    const hasOpening = Boolean(
      input.openingBalance && toDecimal(input.openingBalance).greaterThan(0),
    );
    if (hasCredit || hasOpening) assertCreditPermission(actor);
    // Registering branch is informational: explicit, else the user's default/only branch, else none.
    const branchId = input.branchId
      ? resolveBranchId(actor, input.branchId)
      : (actor.defaultBranchId ?? (actor.branchIds.length === 1 ? actor.branchIds[0]! : null));

    const id = await withTransaction(async (tx) => {
      let code = input.code;
      if (!code) {
        do {
          code = await documentSequenceRepository.next(tx, {
            scope: 'CUSTOMER_CODE',
            prefix: 'CUS-',
            padding: 6,
          });
        } while (await customerRepository.codeExists(code, tx));
      }
      const data: Prisma.CustomerUncheckedCreateInput = {
        code,
        name: input.name,
        creditLimit: input.creditLimit ?? '0',
        registeredBranchId: branchId,
      };
      for (const key of PROFILE_FIELDS) {
        const value = (input as Record<string, unknown>)[key];
        if (value !== undefined) (data as Record<string, unknown>)[key] = value;
      }
      const created = await customerRepository.create(data, tx);
      if (hasOpening) {
        // Opening debt is posted without the credit-limit check (it already exists).
        await customerRepository.update(created.id, { currentBalance: input.openingBalance! }, tx);
        await customerRepository.addLedgerEntry(
          {
            customerId: created.id,
            entryType: 'OPENING_BALANCE',
            debit: roundMoney(input.openingBalance!),
            credit: 0,
            balanceAfter: roundMoney(input.openingBalance!),
            referenceType: 'CUSTOMER',
            referenceId: created.id,
            description: 'Opening balance',
          },
          tx,
        );
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CUSTOMER_CREATED,
        entityType: 'Customer',
        entityId: created.id,
        branchId,
        newValues: {
          code,
          name: input.name,
          creditLimit: input.creditLimit ?? '0',
          openingBalance: input.openingBalance ?? '0',
        },
      });
      return created.id;
    }, TX);
    return customerService.getById(id);
  },

  async update(id: string, input: UpdateCustomerInput, actor: AuthUser, ctx: RequestContext) {
    const before = await loadCustomer(id);
    if (
      input.creditLimit !== undefined &&
      !toDecimal(input.creditLimit).equals(before.creditLimit)
    ) {
      assertCreditPermission(actor);
    }
    const data: Prisma.CustomerUncheckedUpdateInput = {};
    for (const key of PROFILE_FIELDS) {
      const value = (input as Record<string, unknown>)[key];
      if (value !== undefined) (data as Record<string, unknown>)[key] = value;
    }
    if (input.creditLimit !== undefined) data.creditLimit = input.creditLimit;
    const updated = await customerRepository.updateProfile(id, data);
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CUSTOMER_UPDATED,
      entityType: 'Customer',
      entityId: id,
      oldValues: {
        name: before.name,
        phone: before.phone,
        creditLimit: before.creditLimit.toFixed(2),
        isActive: before.isActive,
      },
      newValues: {
        name: updated.name,
        phone: updated.phone,
        creditLimit: updated.creditLimit.toFixed(2),
        isActive: updated.isActive,
      },
    });
    return toCustomerDto(updated);
  },

  async delete(id: string, ctx: RequestContext) {
    const customer = await loadCustomer(id);
    if (!customer.currentBalance.isZero()) {
      throw AppError.unprocessable(
        'BALANCE_OUTSTANDING',
        'Settle the customer balance before deleting',
      );
    }
    const hasHistory = await customerRepository.hasHistory(id);
    await withTransaction(async (tx) => {
      if (hasHistory) {
        await customerRepository.update(
          id,
          { deletedAt: new Date(), isActive: false, phone: null, loyaltyCardNo: null },
          tx,
        );
      } else {
        await customerRepository.hardDelete(id, tx);
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CUSTOMER_DELETED,
        entityType: 'Customer',
        entityId: id,
        metadata: { mode: hasHistory ? 'soft' : 'hard' },
      });
    });
    return { mode: hasHistory ? 'soft' : 'hard' };
  },

  /** Purchase history (completed, returned and cancelled sales) in the user's branches. */
  async sales(id: string, query: CustomerHistoryQuery, actor: AuthUser) {
    await loadCustomer(id);
    const where: Prisma.SaleWhereInput = { customerId: id, status: { not: 'HELD' } };
    const scope = branchScope(actor);
    if (scope) where.branchId = scope;
    if (query.from || query.to)
      where.completedAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    const { items, total } = await saleRepository.list({
      where,
      orderBy: [{ completedAt: { sort: query.sortOrder, nulls: 'last' } }, { id: 'asc' }],
      ...toSkipTake(query),
    });
    return { items: items.map(toSaleSummaryDto), pagination: buildPaginationMeta(query, total) };
  },

  async statement(id: string, range: { from?: Date | undefined; to?: Date | undefined }) {
    const customer = await loadCustomer(id);
    const opening = range.from
      ? toDecimal((await customerRepository.balanceBefore(id, range.from)) ?? 0)
      : ZERO;
    const entries = await customerRepository.ledgerEntries(id, range);
    const closing = entries.length ? entries[entries.length - 1]!.balanceAfter : opening;
    return {
      customer: { id: customer.id, code: customer.code, name: customer.name },
      from: range.from ?? null,
      to: range.to ?? null,
      openingBalance: formatMoney(opening),
      totalDebit: formatMoney(sum(entries.map((e) => e.debit))),
      totalCredit: formatMoney(sum(entries.map((e) => e.credit))),
      closingBalance: formatMoney(closing),
      entries: entries.map((e) => ({
        date: e.createdAt,
        type: e.entryType,
        referenceNo: e.referenceNo,
        description: e.description,
        debit: formatMoney(e.debit),
        credit: formatMoney(e.credit),
        balance: formatMoney(e.balanceAfter),
      })),
    };
  },

  /**
   * Records money received from a customer. It is applied to the given sale,
   * or to the oldest unpaid credit sales first; anything left over remains on
   * the account as store credit. Cash goes into the receiver's open shift.
   */
  async createPayment(
    id: string,
    input: CreateCustomerPaymentInput,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    const customer = await loadCustomer(id);
    const branchId = resolveBranchId(actor, input.branchId);
    const branch = await branchRepository.findBasic(branchId);
    if (!branch) throw AppError.notFound('Branch');
    const amount = roundMoney(input.amount);

    const paymentId = await withTransaction(async (tx) => {
      const outstanding = await customerRepository.lockOutstandingSales(tx, id, input.saleId);
      if (input.saleId && outstanding.length === 0) {
        throw AppError.unprocessable(
          'NOTHING_DUE',
          'This sale has no outstanding balance for this customer',
        );
      }
      if (input.saleId && amount.greaterThan(outstanding[0]!.amountDue)) {
        throw AppError.unprocessable(
          'OVERPAYMENT',
          'Payment exceeds the balance due on this sale',
          {
            amountDue: outstanding[0]!.amountDue.toFixed(2),
          },
        );
      }

      let remaining = amount;
      const applied: Array<{ saleId: string; invoiceNumber: string; amount: Decimal }> = [];
      for (const sale of outstanding) {
        if (remaining.lessThanOrEqualTo(0)) break;
        const take = minDecimal(remaining, sale.amountDue);
        const amountDue = sale.amountDue.minus(take);
        await saleRepository.update(
          sale.id,
          {
            amountDue,
            amountPaid: sale.amountPaid.plus(take),
            paymentStatus: amountDue.isZero() ? 'PAID' : 'PARTIALLY_PAID',
          },
          tx,
        );
        applied.push({ saleId: sale.id, invoiceNumber: sale.invoiceNumber, amount: take });
        remaining = remaining.minus(take);
      }

      const paymentNumber = await nextDocumentNumber(tx, 'CUSTOMER_PAYMENT', branch.code);
      const shift =
        input.method === 'CASH'
          ? await cashShiftRepository.findOpenForCashier(actor.id, branchId, tx)
          : null;
      const newId = randomUUID();
      await customerRepository.createPayment(
        {
          id: newId,
          paymentNumber,
          customerId: id,
          branchId,
          saleId: applied.length === 1 ? applied[0]!.saleId : (input.saleId ?? null),
          amount,
          method: input.method,
          reference: input.reference ?? null,
          provider: input.provider ?? null,
          note: input.note ?? null,
          receivedById: actor.id,
          cashShiftId: shift?.id ?? null,
        },
        tx,
      );
      await customerAccountService.credit(tx, id, amount, {
        entryType: 'PAYMENT',
        referenceType: 'CUSTOMER_PAYMENT',
        referenceId: newId,
        referenceNo: paymentNumber,
        description: applied.length
          ? `Payment applied to ${applied.map((a) => a.invoiceNumber).join(', ')}`
          : 'Payment on account',
      });
      if (shift) {
        await cashDrawerService.record(tx, {
          cashShiftId: shift.id,
          type: 'CUSTOMER_PAYMENT',
          amount,
          referenceType: 'CUSTOMER_PAYMENT',
          referenceId: newId,
          reason: `${paymentNumber} from ${customer.name}`,
          createdById: actor.id,
        });
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CUSTOMER_PAYMENT_RECORDED,
        entityType: 'CustomerPayment',
        entityId: newId,
        branchId,
        metadata: {
          paymentNumber,
          customerId: id,
          amount: amount.toFixed(2),
          method: input.method,
          appliedTo: applied.map((a) => ({
            invoiceNumber: a.invoiceNumber,
            amount: a.amount.toFixed(2),
          })),
          unapplied: remaining.toFixed(2),
        },
      });
      return { id: newId, applied, unapplied: remaining };
    }, TX);

    const payment = (await customerRepository.findPayment(paymentId.id))!;
    return {
      ...toCustomerPaymentDto(payment),
      appliedTo: paymentId.applied.map((a) => ({
        saleId: a.saleId,
        invoiceNumber: a.invoiceNumber,
        amount: formatMoney(a.amount),
      })),
      unapplied: formatMoney(paymentId.unapplied),
    };
  },

  async listPayments(id: string, query: CustomerHistoryQuery) {
    await loadCustomer(id);
    const where: Prisma.CustomerPaymentWhereInput = { customerId: id };
    if (query.from || query.to)
      where.paidAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    const { items, total } = await customerRepository.listPayments({
      where,
      ...toSkipTake(query),
      sortOrder: query.sortOrder,
    });
    return {
      items: items.map(toCustomerPaymentDto),
      pagination: buildPaginationMeta(query, total),
    };
  },

  async loyalty(id: string, query: CustomerHistoryQuery) {
    const customer = await loadCustomer(id);
    const { items, total } = await customerRepository.listLoyalty(id, toSkipTake(query));
    return {
      balance: formatMoney(customer.loyaltyPoints),
      items: items.map((t) => ({
        id: t.id,
        type: t.type,
        points: formatMoney(t.points),
        balanceAfter: formatMoney(t.balanceAfter),
        note: t.note,
        sale: t.sale,
        createdAt: t.createdAt,
      })),
      pagination: buildPaginationMeta(query, total),
    };
  },

  async adjustLoyalty(id: string, points: string, note: string, ctx: RequestContext) {
    await loadCustomer(id);
    await withTransaction(async (tx) => {
      await customerAccountService.adjustLoyalty(tx, id, points, 'ADJUST', null, note);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.LOYALTY_ADJUSTED,
        entityType: 'Customer',
        entityId: id,
        metadata: { points, note },
      });
    }, TX);
    return customerService.getById(id);
  },
};
